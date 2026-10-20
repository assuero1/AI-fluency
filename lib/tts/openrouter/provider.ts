import { maskSecret } from "@/lib/env";
import { selectKokoroVoice } from "@/lib/kokoro/voices";
import { applyTerminalTailPause, synthesizeDeepInfraKokoroSpeech } from "@/lib/tts/deepinfra-kokoro/client";
import { getOpenRouterTTSConfig, OPENROUTER_KOKORO, OPENROUTER_GEMINI_TTS } from "./config";
import { pcmToWav } from "./audio";
import { TTSConfigError, TTSRequestError, type TTSProvider, type TTSProviderDescriptor, type SynthesisRequestOptions, type SynthesizedSpeechResult } from "@/lib/tts/types";
import { normalizeSpeechLanguage } from "@/lib/kokoro/voices";
import { resolveSynthesisRequest, SynthesisValidationError } from "@/lib/kokoro/validation";

export function canFallback(error: unknown) {
  if (error instanceof TTSRequestError) return [408, 425, 429].includes(error.status) || error.status >= 500;
  return error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name));
}

export class OpenRouterTTSProvider implements TTSProvider {
  readonly type = "openrouter" as const;
  constructor(private readonly allowDeepinfraFallback = true) {}
  get model() { return getOpenRouterTTSConfig().model; }
  get descriptor(): TTSProviderDescriptor {
    return {
      id: this.type, vendor: "openrouter", model: this.model,
      capabilities: { supportsStreaming: false, supportsWordTimestamps: false, requiresBufferedNormalization: false },
      cacheVersion: `openrouter-tts-v1:${getOpenRouterTTSConfig().fingerprint}`
    };
  }
  resolveVoice(languageCode?: string) {
    const config = getOpenRouterTTSConfig();
    return config.model === OPENROUTER_KOKORO
      ? selectKokoroVoice(languageCode, config.kokoro.voicesByLanguage, config.kokoro.defaultVoice)
      : config.model === OPENROUTER_GEMINI_TTS ? config.geminiVoice : config.grokVoice;
  }
  getSpeed() {
    const config = getOpenRouterTTSConfig();
    return config.model === OPENROUTER_KOKORO ? config.kokoro.speed : 1;
  }
  getOutputFormat() { return this.model === OPENROUTER_GEMINI_TTS ? "wav" : "mp3"; }
  getSynthesisConfig() {
    const config = getOpenRouterTTSConfig();
    return {
      defaultVoice: this.resolveVoice(), outputFormat: this.getOutputFormat(), speed: this.getSpeed(),
      allowedVoices: [...new Set(config.model === OPENROUTER_KOKORO ? Object.values(config.kokoro.voicesByLanguage) : [this.resolveVoice()])],
      allowedFormats: [this.getOutputFormat()]
    };
  }
  isConfigured() { return Boolean(getOpenRouterTTSConfig().apiKey); }
  getStatus() {
    const config = getOpenRouterTTSConfig();
    return {
      provider: this.type, configured: Boolean(config.apiKey), model: config.model,
      apiKeyMasked: maskSecret(config.apiKey), defaultVoice: this.resolveVoice(),
      outputFormat: this.getOutputFormat(), audioCacheEnabled: Boolean(config.kokoro.cacheDir),
      providerDetails: {
        inferenceProviderSelection: "automatic", fallbackModels: config.fallbackModels,
        deepinfraFallback: config.deepinfraFallback, timeoutMs: config.timeoutMs,
        configurationFingerprint: config.fingerprint
      }
    };
  }
  async synthesizeSpeech(input: string, options?: SynthesisRequestOptions): Promise<SynthesizedSpeechResult> {
    const baseConfig = getOpenRouterTTSConfig();
    const config = { ...baseConfig, deepinfraFallback: baseConfig.deepinfraFallback && this.allowDeepinfraFallback };
    if (!config.apiKey) throw new TTSConfigError("OPENROUTER_TTS_API_KEY or OPENROUTER_API_KEY is required.");
    let request: ReturnType<typeof resolveSynthesisRequest>;
    try { request = resolveSynthesisRequest(input, options, { ...this.getSynthesisConfig(), defaultVoice: this.resolveVoice(options?.languageCode) }); }
    catch (error) {
      if (error instanceof SynthesisValidationError) throw new TTSRequestError(error.message, error.status);
      throw error;
    }
    const models = [config.model, ...config.fallbackModels];
    for (const [index, model] of models.entries()) {
      const isKokoro = model === OPENROUTER_KOKORO;
      const isGemini = model === OPENROUTER_GEMINI_TTS;
      const voice = index === 0 ? request.voice : isKokoro
        ? selectKokoroVoice(request.languageCode, config.kokoro.voicesByLanguage, config.kokoro.defaultVoice)
        : isGemini ? config.geminiVoice : config.grokVoice;
      const text = isKokoro
        ? applyTerminalTailPause(request.text, normalizeSpeechLanguage(request.languageCode), config.kokoro.tailPauseLanguages)
        : request.text;
      const startedAt = performance.now();
      try {
        const response = await fetch(`${config.baseUrl}/audio/speech`, {
          method: "POST", headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, input: text, voice, response_format: isGemini ? "pcm" : "mp3",
            ...(isKokoro ? { speed: index === 0 ? request.speed : config.kokoro.speed } : {}),
            ...(isGemini && config.geminiInstructions ? { instructions: config.geminiInstructions } : {}) }),
          cache: "no-store", signal: AbortSignal.timeout(config.timeoutMs)
        });
        if (!response.ok) {
          // Do not retain upstream bodies: errors may echo learner text or credentials.
          await response.body?.cancel();
          throw new TTSRequestError(`OpenRouter TTS request failed: ${response.status}`, response.status);
        }
        const rawContentType = response.headers.get("content-type") ?? "";
        const contentType = rawContentType.split(";")[0].trim().toLowerCase();
        if (isGemini ? contentType !== "audio/pcm" : !["audio/mpeg", "audio/mp3"].includes(contentType)) {
          await response.body?.cancel();
          throw new TTSRequestError("OpenRouter TTS returned an unexpected audio format.", 502);
        }
        // Finish reading before fallback is possible; never splice audio from different voices.
        const rawAudio = Buffer.from(await response.arrayBuffer());
        const hasMp3Header = rawAudio.subarray(0, 3).toString("ascii") === "ID3"
          || (rawAudio[0] === 0xff && (rawAudio[1] & 0xe0) === 0xe0);
        if (!isGemini && (rawAudio.length < 4 || !hasMp3Header)) throw new TTSRequestError("OpenRouter TTS returned empty or invalid MP3 audio.", 502);
        const audioBuffer = isGemini ? pcmToWav(rawAudio, rawContentType) : rawAudio;
        console.info("[tts-request-result]", { api: "openrouter", model, fallback: index > 0,
          durationMs: Math.round(performance.now() - startedAt), requestId: response.headers.get("x-generation-id") });
        return { ok: true, contentType: isGemini ? "audio/wav" : "audio/mpeg", outputFormat: isGemini ? "wav" : "mp3", voice, audioBuffer, words: [],
          model, api: "openrouter", fallbackUsed: index > 0, requestId: response.headers.get("x-generation-id") };
      } catch (error) {
        const fallback = canFallback(error) && (index < models.length - 1 || config.deepinfraFallback);
        console.warn("[tts-request-failure]", { api: "openrouter", model, fallback,
          durationMs: Math.round(performance.now() - startedAt), status: error instanceof TTSRequestError ? error.status : null });
        if (!fallback) throw error;
      }
    }
    // Use DeepInfra's existing Kokoro transport and language-specific voices, never a Gemini voice.
    console.info("[tts-fallback]", { api: "deepinfra", model: config.kokoro.model });
    const result = await synthesizeDeepInfraKokoroSpeech(request.text, {
      languageCode: request.languageCode, format: request.outputFormat, speed: config.kokoro.speed, timeoutMs: config.timeoutMs,
      voice: selectKokoroVoice(request.languageCode, config.kokoro.voicesByLanguage, config.kokoro.defaultVoice)
    });
    return { ...result, model: config.kokoro.model, api: "deepinfra", fallbackUsed: true };
  }
  async captionedSpeech(input: string, options?: SynthesisRequestOptions) {
    return { ...await this.synthesizeSpeech(input, options), words: [] };
  }
  async testConnection() {
    const result = await this.synthesizeSpeech("Hello, let's practice today.", { languageCode: "en" });
    return { ok: true, provider: this.type, contentType: result.contentType, voice: result.voice,
      outputFormat: result.outputFormat, model: result.model, api: result.api, fallbackUsed: result.fallbackUsed };
  }
}
