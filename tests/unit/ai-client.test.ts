vi.mock("@/lib/ai/content-safety", async () => ({ ...await vi.importActual("@/lib/ai/content-safety"), assertContentSafe: vi.fn(), withContentSafetyPolicy: (messages: unknown) => messages }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getAiConfig = vi.fn(async () => ({
  provider: "test",
  baseUrl: "https://ai.example/v1",
  apiKey: "test-key",
  chatModel: "test-model",
  modelSource: "env" as const,
  temperature: 0.4,
  maxTokens: 1200
}));
const fetcher = vi.fn();

vi.mock("../../lib/ai/config", () => ({ getAiConfig }));

const { createChatCompletion } = await import("../../lib/ai/client");
const { assertContentSafe, AiContentSafetyError } = await import("../../lib/ai/content-safety");

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}

beforeEach(() => {
  fetcher.mockReset();
  vi.mocked(assertContentSafe).mockReset();
  vi.stubGlobal("fetch", fetcher);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createChatCompletion", () => {
  it("preserves an aborted response body instead of retrying it as an empty completion", async () => {
    const aborted = new DOMException("Body read deadline exceeded", "AbortError");
    fetcher.mockResolvedValueOnce({ ok: true, headers: new Headers({ "Content-Type": "application/json" }), json: vi.fn().mockRejectedValue(aborted) });
    await expect(createChatCompletion([{ role: "user", content: "I will book a hotel." }], { operation: "vocabulary.selection", timeoutMs: 15000 })).rejects.toBe(aborted);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not append an internal instruction that can leak into the model response", async () => {
    const messages = [
      { role: "system" as const, content: "Translate the sentence." },
      { role: "user" as const, content: "Let's practice." }
    ];
    fetcher
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "" } }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "Vamos praticar." } }] }));

    await expect(createChatCompletion(messages, { maxTokens: 80, disableThinking: true })).resolves.toMatchObject({ content: "Vamos praticar." });

    const firstPayload = JSON.parse(fetcher.mock.calls[0][1].body as string);
    const retryPayload = JSON.parse(fetcher.mock.calls[1][1].body as string);
    expect(retryPayload.messages).toEqual(messages);
    expect(retryPayload.messages).not.toContainEqual(expect.objectContaining({ content: expect.stringContaining("previous response was empty") }));
    expect(retryPayload.max_tokens).toBeGreaterThan(firstPayload.max_tokens);
  });

  it("retries an empty structured response without forcing JSON mode", async () => {
    const messages = [
      { role: "system" as const, content: "Reply with valid JSON." },
      { role: "user" as const, content: "Continue the conversation." }
    ];
    fetcher
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "   " } }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '{"assistant_reply":"Let\'s continue."}' } }] }));

    await expect(createChatCompletion(messages, { maxTokens: 1200, responseFormat: "json", disableThinking: true })).resolves.toMatchObject({
      content: '{"assistant_reply":"Let\'s continue."}'
    });

    const fallbackPayload = JSON.parse(fetcher.mock.calls[1][1].body as string);
    expect(fallbackPayload.messages).toEqual(messages);
    expect(fallbackPayload.response_format).toBeUndefined();
    expect(fallbackPayload.thinking).toEqual({ type: "disabled" });
  });
});

describe("moderation at completion boundaries", () => {
  it("lets the tutor answer or redirect input and checks only its output", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "Hablemos de tu trabajo con bodas." } }] }));
    await expect(createChatCompletion([{ role: "user", content: "Trabajo en otro lugar, mi trabajo es película de bodas." }])).resolves.toMatchObject({ content: "Hablemos de tu trabajo con bodas." });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(assertContentSafe).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.any(Object), "Hablemos de tu trabajo con bodas.");
  });
  it("does not deliver an unsafe empty-response retry", async () => {
    vi.mocked(assertContentSafe).mockRejectedValueOnce(new Error("blocked output"));
    fetcher.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "" } }] })).mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "unsafe retry" } }] }));
    await expect(createChatCompletion([{ role: "user", content: "safe question" }])).rejects.toThrow("blocked output");
    expect(assertContentSafe).toHaveBeenLastCalledWith(expect.any(Array), expect.any(Object), "unsafe retry");
  });
  it("regenerates a rejected response once and independently checks the replacement", async () => {
    const messages = [{ role: "user" as const, content: "A learner request" }];
    vi.mocked(assertContentSafe).mockRejectedValueOnce(new AiContentSafetyError("internal rejection")).mockResolvedValueOnce(undefined);
    fetcher.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '{"assistant_reply":"rejected","corrections":[]}' } }], usage: {total_tokens: 5} }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '{"assistant_reply":"Vamos practicar otra situación.","corrections":[]}' } }], usage: {total_tokens: 7} }));
    const result = await createChatCompletion(messages, { responseFormat: "json", operation: "chat.turn", timeoutMs: 25000 });
    expect(result.content).not.toContain('rejected');
    expect(result.tokensUsed).toBe(12);
    expect(assertContentSafe).toHaveBeenCalledTimes(2);
    expect(assertContentSafe).toHaveBeenLastCalledWith(expect.any(Array), expect.any(Object), result.content);
    const payload = JSON.parse(fetcher.mock.calls[1][1].body);
    expect(payload.response_format).toEqual({ type: 'json_object' });
    expect(payload.messages.at(-1)).toMatchObject({ role: 'system', content: expect.stringContaining('redirect') });
    expect(JSON.stringify(payload)).not.toContain('"assistant_reply":"rejected"');
    expect(messages).toHaveLength(1);
  });
  it("never exposes either unsafe response and returns a neutral recoverable error after one regeneration", async () => {
    vi.mocked(assertContentSafe).mockRejectedValue(new AiContentSafetyError("Vamos manter a prática adequada para maiores de 13 anos"));
    fetcher.mockImplementation(async () => jsonResponse({ choices: [{ message: { content: 'unchecked answer' } }] }));
    await expect(createChatCompletion([{ role: 'user', content: 'test' }])).rejects.toMatchObject({ status: 503, message: 'Não foi possível preparar esta resposta. Tente novamente.' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(assertContentSafe).toHaveBeenCalledTimes(2);
  });
  it("does not regenerate or deliver unchecked content when verification is unavailable", async () => {
    vi.mocked(assertContentSafe).mockRejectedValue(new AiContentSafetyError('verification unavailable', 503));
    fetcher.mockImplementation(async () => jsonResponse({ choices: [{ message: { content: 'unchecked answer' } }] }));
    await expect(createChatCompletion([{ role: 'user', content: 'test' }])).rejects.toMatchObject({ status: 503, message: 'Não foi possível preparar esta resposta. Tente novamente.' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
