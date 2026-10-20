import { getEnv } from "@/lib/env";
import { getOpenRouterTTSConfig } from "@/lib/tts/openrouter/config";
import { TTSConfigError } from "@/lib/tts/types";

export function getDeepInfraOpenRouterFallback() {
  const enabled = getEnv("DEEPINFRA_KOKORO_OPENROUTER_FALLBACK");
  if (!enabled || enabled === "false") return null;
  if (enabled !== "true") throw new TTSConfigError("DEEPINFRA_KOKORO_OPENROUTER_FALLBACK must be true or false.");
  const config = getOpenRouterTTSConfig();
  return { fingerprint: config.fingerprint, model: config.model, timeoutMs: config.timeoutMs };
}
