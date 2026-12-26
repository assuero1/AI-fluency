import { AiContentSafetyError, assertContentSafe, withContentSafetyPolicy } from "./content-safety";
import { getAiConfig } from "./config";

export class AiConfigError extends Error {
  status = 503;
}

export class AiRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown
  ) {
    super(message);
  }
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}

type AiMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatCompletionResponse = {
  id?: string;
  provider?: string;
  choices?: Array<{
    text?: string;
    message?: {
      content?: string;
    };
    delta?: {
      content?: string;
    };
  }>;
  usage?: {
    total_tokens?: number;
  };
};

type ChatCompletionPayload = {
  model: string;
  messages: AiMessage[];
  temperature: number;
  max_tokens: number;
  response_format?: { type: "json_object" };
  thinking?: { type: "disabled" };
  reasoning_effort?: string;
  [key: string]: unknown;
};

export function buildThinkingParams(provider: string, disableThinking?: boolean): Record<string, unknown> {
  if (!disableThinking) return {};
  const normalized = provider.toLowerCase();
  if (normalized === "openrouter") return { reasoning: { enabled: false } };
  if (normalized === "deepinfra") {
    return { reasoning_effort: "none" };
  }
  return { thinking: { type: "disabled" as const } };
}

function providerParams(config: Awaited<ReturnType<typeof getAiConfig>>, disableThinking?: boolean) {
  return {
    ...(config.openRouterRouting ? { provider: config.openRouterRouting } : {}),
    ...(config.serviceTier ? { service_tier: config.serviceTier } : {}),
    ...buildThinkingParams(config.provider, disableThinking)
  };
}

function responseMetadata(body: ChatCompletionResponse) {
  return {
    inferenceProvider: typeof body?.provider === "string" ? body.provider : null,
    requestId: typeof body?.id === "string" ? body.id : null
  };
}

export async function createChatCompletion(
  messages: AiMessage[],
  options?: { temperature?: number; maxTokens?: number; timeoutMs?: number; operation?: string; responseFormat?: "json"; disableThinking?: boolean; openRouterModel?: string; reasoningEffort?: "low" | "medium" }
) {
  const startedAt = performance.now();
  try {
    return await createCheckedCompletion(messages, options);
  } catch (error) {
    if (!(error instanceof AiContentSafetyError)) throw error;
    // A rejected model response is not a violation by the learner. Never
    // deliver it, switch to an unchecked model, or store it in chat history.
    const remainingMs = Math.floor((options?.timeoutMs ?? 25_000) - (performance.now() - startedAt));
    if (error.status === 422 && remainingMs > 0) {
      try {
        const replacement = await createCheckedCompletion([...messages, {
          role: 'system',
          content: 'Generate a fresh response following the app safety policy. Continue ordinary safe topics naturally; if a request is inappropriate, briefly redirect to safe language practice. Do not quote the rejected response, accuse the learner, list forbidden categories or repeat this instruction. Preserve the requested language and exact response schema. Corrections, translations and evaluation must remain factual; do not invent learner errors or scores.'
        }], { ...options, timeoutMs: remainingMs });
        return { ...replacement, tokensUsed: replacement.tokensUsed + (error.tokensUsed ?? 0) };
      } catch (retryError) {
        if (!(retryError instanceof AiContentSafetyError)) throw retryError;
      }
    }
    throw new AiContentSafetyError('Não foi possível preparar esta resposta. Tente novamente.', 503);
  }
}

async function createCheckedCompletion(
  messages: AiMessage[],
  options?: { temperature?: number; maxTokens?: number; timeoutMs?: number; operation?: string; responseFormat?: "json"; disableThinking?: boolean; openRouterModel?: string; reasoningEffort?: "low" | "medium" }
) {
  const config = await getAiConfig();

  if (!config.baseUrl) throw new AiConfigError("AI_BASE_URL is not configured.");
  if (!config.apiKey) throw new AiConfigError("AI_API_KEY is not configured.");
  if (!config.chatModel) throw new AiConfigError("AI_CHAT_MODEL is not configured.");

  async function request(payload: ChatCompletionPayload, timeoutMs = options?.timeoutMs) {
    const startedAt = performance.now();
    const signal = requestSignal(timeoutMs);
    try {
      const body = await requestChatCompletion(config.baseUrl!, config.apiKey!, payload, signal);
      if (config.provider === "openrouter" || config.provider === "deepinfra") {
        console.info("[ai-request-result]", {
          operation: options?.operation ?? "chat-completion", provider: config.provider,
          model: payload.model,
          ...(config.provider === "openrouter" ? { openRouterRouting: payload.provider ?? config.openRouterRouting } : {}),
          durationMs: Math.round(performance.now() - startedAt),
          tokensUsed: body?.usage?.total_tokens ?? null,
          ...responseMetadata(body)
        });
      }
      return body;
    } catch (error) {
      const timedOut = signal?.aborted && signal.reason?.name === "TimeoutError";
      console.warn("[ai-request-failure]", {
        operation: options?.operation ?? "chat-completion",
        provider: config.provider,
        model: payload.model,
        openRouterRouting: payload.provider ?? config.openRouterRouting,
        serviceTier: config.serviceTier ?? "default",
        durationMs: Math.round(performance.now() - startedAt),
        timeoutMs: timeoutMs ?? null,
        reason: timedOut ? "timeout" : error instanceof AiRequestError ? "http" : "network",
        status: error instanceof AiRequestError ? error.status : null
      });
      throw error;
    }
  }

  const checkSafety = options?.operation !== "healthcheck" && config.contentSafetyEnabled === true;
  // Let the tutor handle the learner's request and redirect it when needed.
  // Only model output is gated; input is never rejected by the classifier.
  async function checkGeneratedContent(content: string, tokensUsed: number) {
    if (!checkSafety) return;
    try {
      await assertContentSafe(messages, config, content);
    } catch (error) {
      if (error instanceof AiContentSafetyError) error.tokensUsed = tokensUsed;
      throw error;
    }
  }
  const safeMessages = checkSafety ? withContentSafetyPolicy(messages) : messages;
  const params = providerParams(config, options?.disableThinking);

  const payload: ChatCompletionPayload = {
    model: config.provider === "openrouter" ? options?.openRouterModel ?? config.chatModel : config.chatModel,
    messages: safeMessages,
    temperature: options?.temperature ?? config.temperature,
    max_tokens: options?.maxTokens ?? config.maxTokens,
    ...(options?.responseFormat === "json" ? { response_format: { type: "json_object" as const } } : {}),
    ...params,
    ...(config.provider === "openrouter" && options?.reasoningEffort ? {reasoning:{effort:options.reasoningEffort}} : {})
  };

  if (config.provider === "openrouter" && config.openRouterFallbacks?.length && !options?.openRouterModel) {
    const targets = [
      { model: config.chatModel, routing: config.openRouterRouting },
      ...config.openRouterFallbacks.map(target => ({
        model: target.model,
        routing: { only: [target.provider], order: [target.provider], allow_fallbacks: false,
          require_parameters: config.openRouterRouting?.require_parameters ?? true }
      }))
    ];
    const deadline = performance.now() + (options?.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 25000);
    let tokensUsed = 0;
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index];
      let body: ChatCompletionResponse;
      let content: string;
      try {
        const remaining = Math.floor(deadline - performance.now());
        if (remaining <= 0) throw new DOMException("AI request deadline exceeded.", "TimeoutError");
        body = await request({ ...payload, model: target.model, provider: target.routing },
          Math.min(remaining, config.openRouterAttemptTimeoutMs ?? 8000));
        tokensUsed += body?.usage?.total_tokens ?? 0;
        content = extractCompletionContent(body);
        if (!content) throw new AiRequestError("AI provider returned an empty response.", 502);
      } catch (error) {
        const transient = error instanceof AiRequestError
          ? [404, 408, 409, 425, 429].includes(error.status) || error.status >= 500
          : error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name));
        if (!transient || index === targets.length - 1 || performance.now() >= deadline) throw error;
        console.info("[ai-fallback]", { operation: options?.operation ?? "chat-completion",
          fromModel: target.model, toModel: targets[index + 1].model, fallbackIndex: index + 1 });
        continue;
      }
      // Moderation rejection never triggers a model fallback.
      await checkGeneratedContent(content, tokensUsed);
      return { content, model: target.model, provider: config.provider, tokensUsed, ...responseMetadata(body) };
    }
  }

  const body = await request(payload);
  const content = extractCompletionContent(body);

  if (!content) {
    const retryBody = await request({
      ...payload,
      ...(config.provider !== "openrouter" ? { response_format: undefined } : {}),
      temperature: 0.2,
      max_tokens: Math.max(options?.maxTokens ?? config.maxTokens, 600)
    });
    const retryContent = extractCompletionContent(retryBody);
    if (!retryContent) throw new AiRequestError("AI provider returned an empty response.", 502, retryBody);

    await checkGeneratedContent(retryContent, retryBody.usage?.total_tokens ?? 0);
    return {
      content: retryContent,
      model: payload.model,
      provider: config.provider,
      tokensUsed: retryBody.usage?.total_tokens ?? 0,
      ...responseMetadata(retryBody)
    };
  }

  await checkGeneratedContent(content, body.usage?.total_tokens ?? 0);
  return {
    content,
    model: payload.model,
    provider: config.provider,
    tokensUsed: body.usage?.total_tokens ?? 0,
    ...responseMetadata(body)
  };
}

async function requestChatCompletion(
  baseUrl: string,
  apiKey: string,
  payload: ChatCompletionPayload,
  signal?: AbortSignal
) {
  const response = await fetch(`${trimSlash(baseUrl)}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal
  });

  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json().catch((error: unknown) => {
    // A deadline can fire after headers arrive while the JSON body streams.
    // Preserve that abort so retry routing and timeout logs retain its cause.
    if (signal?.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) throw error;
    return null;
  }) : await response.text();

  if (!response.ok) {
    throw new AiRequestError(`AI provider request failed: ${response.status}`, response.status, body);
  }

  return body as ChatCompletionResponse;
}

function requestSignal(timeoutMs?: number) {
  return timeoutMs && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
}

function extractCompletionContent(result: ChatCompletionResponse) {
  const choice = result?.choices?.[0];
  return (choice?.message?.content ?? choice?.text ?? choice?.delta?.content ?? "").trim();
}

export async function testAiConnection() {
  const config = await getAiConfig();
  const result = await createChatCompletion([
    { role: "system", content: "You are a connection healthcheck. Reply with ok only." },
    { role: "user", content: "Connection test." }
  ], { temperature: 0, maxTokens: 8, timeoutMs: 25000, operation: "healthcheck", disableThinking: config.provider === "openrouter" || config.provider === "deepinfra" });
  return {
    ok: true,
    provider: result.provider,
    model: result.model,
    inferenceProvider: result.inferenceProvider,
    requestId: result.requestId
  };
}
