import {
  captionedDeepInfraKokoroSpeech,
  streamDeepInfraKokoroSpeech,
  synthesizeDeepInfraKokoroSpeech,
  testDeepInfraKokoroConnection
} from "@/lib/tts/deepinfra-kokoro/client";
import { getDeepInfraKokoroConfig } from "@/lib/tts/deepinfra-kokoro/config";
import { getDeepInfraKokoroStatus } from "@/lib/tts/deepinfra-kokoro/config";
import { OpenRouterTTSProvider, canFallback } from "@/lib/tts/openrouter/provider";
import { getDeepInfraOpenRouterFallback } from "./fallback";
import { resolveSynthesisRequest, SynthesisValidationError } from "@/lib/kokoro/validation";
import { TTSRequestError } from "@/lib/tts/types";
import { selectKokoroVoice } from "@/lib/kokoro/voices";
import type {
  CaptionedSpeechResult,
  StreamedSpeechResult,
  SynthesizedSpeechResult,
  SynthesisRequestOptions,
  TTSConnectionTestResult,
  TTSProvider,
  TTSProviderDescriptor,
  TTSStatus
} from "@/lib/tts/types";

export class DeepInfraKokoroTTSProvider implements TTSProvider {
  readonly type = "deepinfra-kokoro" as const;

  get model() {
    return getDeepInfraKokoroConfig().model;
  }

  get descriptor(): TTSProviderDescriptor {
    const config = getDeepInfraKokoroConfig();
    return {
      id: this.type,
      vendor: "deepinfra",
      model: config.model,
      capabilities: {
        supportsStreaming: true,
        supportsWordTimestamps: false,
        requiresBufferedNormalization: false
      },
      cacheVersion: "di-kokoro-v2"
    };
  }

  async synthesizeSpeech(input: string, options?: SynthesisRequestOptions): Promise<SynthesizedSpeechResult> {
    const fallback = getDeepInfraOpenRouterFallback();
    if (!fallback) return synthesizeDeepInfraKokoroSpeech(input, options);
    // Validate primary options first; never send a Kokoro voice/format to another model.
    try { resolveSynthesisRequest(input, options, { ...this.getSynthesisConfig(), defaultVoice: this.resolveVoice(options?.languageCode) }); }
    catch (error) {
      if (error instanceof SynthesisValidationError) throw new TTSRequestError(error.message, error.status);
      throw error;
    }
    try {
      return { ...await synthesizeDeepInfraKokoroSpeech(input, { ...options, timeoutMs: fallback.timeoutMs }),
        model: this.model, api: "deepinfra", fallbackUsed: false };
    } catch (error) {
      if (!canFallback(error)) throw error;
      console.warn("[tts-fallback]", { api: "openrouter", model: fallback.model, primary: "deepinfra-kokoro" });
      const result = await new OpenRouterTTSProvider(false).synthesizeSpeech(input, { languageCode: options?.languageCode });
      return { ...result, fallbackUsed: true };
    }
  }

  async captionedSpeech(input: string, options?: SynthesisRequestOptions): Promise<CaptionedSpeechResult> {
    if (getDeepInfraOpenRouterFallback()) return { ...await this.synthesizeSpeech(input, options), words: [] };
    const result = await captionedDeepInfraKokoroSpeech(input, options);
    return {
      ok: true,
      contentType: result.contentType,
      outputFormat: result.outputFormat,
      voice: result.voice,
      audioBuffer: result.audioBuffer,
      words: result.words
    };
  }

  async streamSpeech(input: string, options?: SynthesisRequestOptions): Promise<StreamedSpeechResult> {
    if (getDeepInfraOpenRouterFallback()) {
      const result = await this.synthesizeSpeech(input, options);
      return { ...result, speed: options?.speed ?? this.getSpeed(), audioStream: new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new Uint8Array(result.audioBuffer)); controller.close(); }
      }) };
    }
    const result = await streamDeepInfraKokoroSpeech(input, options);
    return {
      audioStream: result.audioStream,
      contentType: result.contentType,
      outputFormat: result.outputFormat,
      voice: result.voice,
      speed: result.speed
    };
  }

  async testConnection(): Promise<TTSConnectionTestResult> {
    if (getDeepInfraOpenRouterFallback()) {
      const result = await this.synthesizeSpeech("Hello, let's practice today.", { languageCode: "en" });
      return { ok: true, provider: this.type, contentType: result.contentType, outputFormat: result.outputFormat,
        voice: result.voice, api: result.api, model: result.model, fallbackUsed: result.fallbackUsed };
    }
    const result = await testDeepInfraKokoroConnection();
    return {
      ok: true,
      provider: this.type,
      contentType: result.contentType,
      voice: result.voice,
      outputFormat: result.outputFormat
    };
  }

  getStatus(): TTSStatus {
    const status = getDeepInfraKokoroStatus();
    return {
      provider: this.type,
      configured: status.configured,
      model: status.model,
      apiKeyMasked: status.apiKeyMasked,
      defaultVoice: status.defaultVoice,
      outputFormat: status.outputFormat,
      audioCacheEnabled: status.audioCacheEnabled,
      providerDetails: {
        baseUrl: status.baseUrl,
        model: status.model,
        serviceTier: status.serviceTier,
        voicesByLanguage: status.voicesByLanguage,
        speed: status.speed,
        openrouterFallbackModel: getDeepInfraOpenRouterFallback()?.model ?? null
      }
    };
  }

  resolveVoice(languageCode?: string): string {
    const config = getDeepInfraKokoroConfig();
    return selectKokoroVoice(languageCode, config.voicesByLanguage, config.defaultVoice);
  }

  getSynthesisConfig() {
    const config = getDeepInfraKokoroConfig();
    return {
      defaultVoice: config.defaultVoice,
      outputFormat: config.outputFormat,
      speed: config.speed,
      allowedVoices: Object.values(config.voicesByLanguage),
      allowedFormats: [config.outputFormat]
    };
  }

  getSpeed(): number {
    return getDeepInfraKokoroConfig().speed;
  }

  getOutputFormat(): string {
    return getDeepInfraKokoroConfig().outputFormat;
  }

  isConfigured(): boolean {
    return Boolean(getDeepInfraKokoroStatus().configured);
  }
}
