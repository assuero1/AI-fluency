import { getEnv, getFirstEnv, maskSecret } from "@/lib/env";
import { getActiveModelOverride } from "./model-settings";
import { getOpenRouterRouting, getOpenRouterFallbacks, getOpenRouterAttemptTimeout } from "./openrouter-config";

export const DEEPINFRA_DEFAULT_AI_BASE_URL = "https://api.deepinfra.com/v1/openai";
export const DEEPINFRA_DEFAULT_AI_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
export const DEEPINFRA_ALLOWED_SERVICE_TIERS = ["default", "priority", "flex"] as const;

export function resolveDeepInfraServiceTier() {
  const raw = getEnv("DEEPINFRA_AI_SERVICE_TIER");
  if (!raw) return undefined;
  const value = raw.toLowerCase();
  if (!DEEPINFRA_ALLOWED_SERVICE_TIERS.includes(value as (typeof DEEPINFRA_ALLOWED_SERVICE_TIERS)[number])) {
    throw new Error(
      `DEEPINFRA_AI_SERVICE_TIER must be one of: ${DEEPINFRA_ALLOWED_SERVICE_TIERS.join(", ")}.`
    );
  }
  return value;
}

export async function getAiConfig() {
  const modelSelection = getEnv("AI_MODEL_SOURCE") ?? "settings";
  if (modelSelection !== "env" && modelSelection !== "settings") throw new Error("AI_MODEL_SOURCE must be env or settings.");
  const override = modelSelection === "settings" ? await getActiveModelOverride() : { chatModel: null };
  const provider = (getEnv("AI_PROVIDER") ?? "openai").toLowerCase();
  const isDeepInfra = provider === "deepinfra";

  const isOpenRouter = provider === "openrouter";
  const baseUrl = (isOpenRouter ? getEnv("OPENROUTER_BASE_URL") : undefined) ?? getEnv("AI_BASE_URL") ??
    (isDeepInfra ? DEEPINFRA_DEFAULT_AI_BASE_URL : isOpenRouter ? "https://openrouter.ai/api/v1" : undefined);
  const apiKey = (isOpenRouter ? getEnv("OPENROUTER_API_KEY") : undefined) ?? getEnv("AI_API_KEY") ?? (isDeepInfra ? getFirstEnv(["DEEPINFRA_API_KEY", "DEEPINFRA_TOKEN"]) : undefined);
  const chatModel =
    override.chatModel ??
    (isOpenRouter ? getEnv("OPENROUTER_AI_MODEL") : undefined) ??
    getEnv("AI_CHAT_MODEL") ??
    (isDeepInfra ? (getEnv("DEEPINFRA_AI_MODEL") ?? DEEPINFRA_DEFAULT_AI_MODEL) : undefined);

  return {
    provider,
    modelSelection,
    openRouterRouting: isOpenRouter ? getOpenRouterRouting() : undefined,
    openRouterFallbacks: isOpenRouter ? getOpenRouterFallbacks() : [],
    openRouterAttemptTimeoutMs: isOpenRouter ? getOpenRouterAttemptTimeout() : undefined,
    baseUrl,
    apiKey,
    chatModel,
    modelSource: override.chatModel ? ("teable" as const) : ("env" as const),
    temperature: Number(getEnv("AI_TEMPERATURE") ?? 0.4),
    maxTokens: Number(getEnv("AI_MAX_TOKENS") ?? 1200),
    serviceTier: isDeepInfra ? resolveDeepInfraServiceTier() : undefined,
    contentSafetyEnabled: getEnv("AI_CONTENT_SAFETY_ENABLED") === "true"
  };
}

export async function getAiStatus() {
  const config = await getAiConfig();
  return {
    configured: Boolean(config.baseUrl && config.apiKey && config.chatModel),
    provider: config.provider,
    baseUrlConfigured: Boolean(config.baseUrl),
    apiKeyConfigured: Boolean(config.apiKey),
    apiKeyMasked: maskSecret(config.apiKey),
    chatModelConfigured: Boolean(config.chatModel),
    chatModel: config.chatModel ?? null,
    modelSource: config.modelSource,
    modelSelection: config.modelSelection,
    openRouterRouting: config.openRouterRouting,
    openRouterFallbacks: config.openRouterFallbacks,
    openRouterAttemptTimeoutMs: config.openRouterAttemptTimeoutMs,
    serviceTier: config.serviceTier ?? null,
    contentSafetyEnabled: config.contentSafetyEnabled
  };
}
