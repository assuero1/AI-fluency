import { createHash } from "node:crypto";
import { getEnv } from "@/lib/env";
import { getDeepInfraKokoroConfig } from "@/lib/tts/deepinfra-kokoro/config";
import { TTSConfigError } from "@/lib/tts/types";

export const OPENROUTER_KOKORO = "hexgrad/kokoro-82m";
export const OPENROUTER_GEMINI_TTS = "google/gemini-3.8-flash-lite-tts";
export const OPENROUTER_GROK_TTS = "x-ai/grok-voice-tts-1.0";
const supportedModels = [OPENROUTER_KOKORO, OPENROUTER_GEMINI_TTS, OPENROUTER_GROK_TTS];

function booleanEnv(name: string) {
  const value = getEnv(name);
  if (!value || value === "false") return false;
  if (value === "true") return true;
  throw new TTSConfigError(`${name} must be true or false.`);
}

export function getOpenRouterTTSConfig() {
  const model = getEnv("OPENROUTER_TTS_MODEL") ?? OPENROUTER_KOKORO;
  const rawFallbacks = getEnv("OPENROUTER_TTS_FALLBACK_MODELS");
  const fallbackModels = rawFallbacks ? [...new Set(rawFallbacks.split(",").map((part) => part.trim()))] : [];
  if ([model, ...fallbackModels].some((candidate) => !supportedModels.includes(candidate))) {
    throw new TTSConfigError(`OpenRouter TTS models must be one of: ${supportedModels.join(", ")}.`);
  }
  if (fallbackModels.includes(model)) throw new TTSConfigError("OPENROUTER_TTS_FALLBACK_MODELS must not repeat the primary model.");
  // Speech routing ignores order/only/ignore. Reject rather than promise a restriction we cannot enforce.
  if (getEnv("OPENROUTER_TTS_PROVIDERS")) throw new TTSConfigError("OpenRouter speech does not support selecting inference providers. Leave OPENROUTER_TTS_PROVIDERS empty.");
  const timeoutMs = Number(getEnv("OPENROUTER_TTS_TIMEOUT_MS") ?? 12000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 15000) {
    throw new TTSConfigError("OPENROUTER_TTS_TIMEOUT_MS must be an integer between 1000 and 15000.");
  }
  const kokoro = getDeepInfraKokoroConfig();
  const geminiVoice = getEnv("OPENROUTER_TTS_GEMINI_VOICE") ?? "Kore";
  const grokVoice = getEnv("OPENROUTER_TTS_GROK_VOICE") ?? "eve";
  const geminiInstructions = getEnv("OPENROUTER_TTS_GEMINI_INSTRUCTIONS");
  const deepinfraFallback = booleanEnv("OPENROUTER_TTS_DEEPINFRA_FALLBACK");
  const baseUrl = (getEnv("OPENROUTER_TTS_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const profile = {
    audioVersion: 2,
    baseUrl, model, fallbackModels, deepinfraFallback, geminiVoice, geminiInstructions, grokVoice,
    kokoroModel: kokoro.model, kokoroVoices: kokoro.voicesByLanguage,
    kokoroSpeed: kokoro.speed, kokoroTailLanguages: [...kokoro.tailPauseLanguages],
    kokoroTier: kokoro.serviceTier, timeoutMs
  };
  return {
    ...profile, apiKey: getEnv("OPENROUTER_TTS_API_KEY") ?? getEnv("OPENROUTER_API_KEY"),
    kokoro, outputFormat: model === OPENROUTER_GEMINI_TTS ? "wav" : "mp3",
    fingerprint: createHash("sha256").update(JSON.stringify(profile)).digest("hex")
  };
}
