import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getEnv } from "@/lib/env";
import { getActiveTTSProvider } from "@/lib/tts/factory";
import { getDeepInfraOpenRouterFallback } from "@/lib/tts/deepinfra-kokoro/fallback";
import { getOpenRouterTTSConfig } from "@/lib/tts/openrouter/config";
import { TTSConfigError, TTSRequestError, type SynthesisRequestOptions, type TTSProviderType } from "@/lib/tts/types";
import { resolveSynthesisRequest, SynthesisValidationError } from "./validation";

const TOKEN_AAD = Buffer.from("talkito:transient-audio:v1");
const TOKEN_TTL_MS = 5 * 60 * 1000;

type TransientAudioPayload = {
  version: 1;
  expiresAt: number;
  provider: TTSProviderType;
  configurationFingerprint?: string;
  text: string;
  voice: string;
  format: string;
  speed: number;
  languageCode?: string;
};

export type TransientSpeech = {
  audioId: string;
  audioUrl: string;
  contentType: string;
  outputFormat: string;
  voice: string;
  cached: false;
  words: [];
};

/**
 * A Vercel não possui disco compartilhado entre a rota que prepara o áudio e
 * a rota que o reproduz. Este modo é propositalmente efêmero: o GET autenticado
 * sintetiza e transmite a frase, sem gravá-la no filesystem da função.
 */
export function usesTransientAudioDelivery() {
  return getEnv("AUDIO_DELIVERY_MODE") === "transient-stream";
}

export function prepareTransientSpeech(input: string, options?: SynthesisRequestOptions): TransientSpeech {
  const provider = getActiveTTSProvider();
  let request: ReturnType<typeof resolveSynthesisRequest>;
  try {
    request = resolveSynthesisRequest(input, options, provider.getSynthesisConfig());
  } catch (error) {
    if (error instanceof SynthesisValidationError) throw new TTSRequestError(error.message, error.status);
    throw error;
  }

  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const token = seal({
    version: 1,
    expiresAt,
    provider: provider.type,
    ...(provider.type === "openrouter" ? { configurationFingerprint: getOpenRouterTTSConfig().fingerprint }
      : provider.type === "deepinfra-kokoro" && getDeepInfraOpenRouterFallback()
        ? { configurationFingerprint: getDeepInfraOpenRouterFallback()!.fingerprint } : {}),
    text: request.text,
    voice: request.voice,
    format: request.outputFormat,
    speed: request.speed,
    languageCode: request.languageCode
  });
  const audioId = createHash("sha256").update(token).digest("hex");

  return {
    audioId,
    audioUrl: `/api/voice/stream/${token}`,
    contentType: contentTypeFor(request.outputFormat),
    outputFormat: request.outputFormat,
    voice: request.voice,
    cached: false,
    words: []
  };
}

export async function streamTransientSpeech(token: string) {
  const payload = open(token);
  if (payload.expiresAt <= Date.now()) throw new TTSRequestError("Áudio expirado. Toque para gerar novamente.", 410);

  const provider = getActiveTTSProvider();
  if (provider.type !== payload.provider) throw new TTSRequestError("A configuração de voz mudou. Toque para gerar novamente.", 409);
  const currentFingerprint = provider.type === "openrouter" ? getOpenRouterTTSConfig().fingerprint
    : provider.type === "deepinfra-kokoro" ? getDeepInfraOpenRouterFallback()?.fingerprint : undefined;
  if (payload.configurationFingerprint !== currentFingerprint) {
    throw new TTSRequestError("A configuração de voz mudou. Toque para gerar novamente.", 409);
  }

  let request: ReturnType<typeof resolveSynthesisRequest>;
  try {
    request = resolveSynthesisRequest(payload.text, {
      voice: payload.voice,
      format: payload.format,
      speed: payload.speed,
      languageCode: payload.languageCode
    }, provider.getSynthesisConfig());
  } catch (error) {
    if (error instanceof SynthesisValidationError) throw new TTSRequestError(error.message, error.status);
    throw error;
  }

  const options = {
    voice: request.voice,
    format: request.outputFormat,
    speed: request.speed,
    languageCode: request.languageCode
  };

  // Match the complete synthesis used by the local cache. Kokoro's upstream
  // streaming output can shorten the final phoneme/tail. Keep the whole file
  // in memory for this request; Vercel does not need a shared filesystem.
  if (provider.type === "deepinfra-kokoro" || provider.type === "openrouter") {
    const result = await provider.synthesizeSpeech(request.text, options);
    return {
      audioStream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(result.audioBuffer));
          controller.close();
        }
      }),
      contentType: result.contentType,
      outputFormat: result.outputFormat,
      voice: result.voice,
      speed: request.speed
    };
  }

  if (!provider.streamSpeech) throw new TTSConfigError("O provedor de voz atual não suporta transmissão de áudio.");
  return provider.streamSpeech(request.text, options);
}

function tokenKey() {
  const secret = getEnv("ENCRYPTION_SECRET");
  if (!secret) throw new TTSConfigError("ENCRYPTION_SECRET is required for transient audio delivery.");
  return createHash("sha256").update(secret).digest();
}

function seal(payload: TransientAudioPayload) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tokenKey(), iv);
  cipher.setAAD(TOKEN_AAD);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

function open(token: string): TransientAudioPayload {
  if (!/^[A-Za-z0-9_-]{40,8192}$/.test(token)) throw new TTSRequestError("Link de áudio inválido.", 400);
  try {
    const encoded = Buffer.from(token, "base64url");
    const iv = encoded.subarray(0, 12);
    const tag = encoded.subarray(12, 28);
    const ciphertext = encoded.subarray(28);
    if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) throw new Error("Invalid token layout");
    const decipher = createDecipheriv("aes-256-gcm", tokenKey(), iv);
    decipher.setAAD(TOKEN_AAD);
    decipher.setAuthTag(tag);
    return parsePayload(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
  } catch (error) {
    if (error instanceof TTSRequestError) throw error;
    throw new TTSRequestError("Link de áudio inválido.", 400);
  }
}

function parsePayload(value: string): TransientAudioPayload {
  const payload = JSON.parse(value) as Partial<TransientAudioPayload>;
  if (
    payload.version !== 1
    || !Number.isFinite(payload.expiresAt)
    || typeof payload.text !== "string"
    || typeof payload.voice !== "string"
    || typeof payload.format !== "string"
    || !Number.isFinite(payload.speed)
    || !isProviderType(payload.provider)
    || (payload.configurationFingerprint !== undefined && typeof payload.configurationFingerprint !== "string")
    || (payload.languageCode !== undefined && typeof payload.languageCode !== "string")
  ) {
    throw new TTSRequestError("Link de áudio inválido.", 400);
  }
  return payload as TransientAudioPayload;
}

function isProviderType(value: unknown): value is TTSProviderType {
  return value === "kokoro-vps" || value === "deepinfra-kokoro" || value === "deepinfra-chatterbox" || value === "openrouter";
}

function contentTypeFor(format: string) {
  switch (format) {
    case "mp3": return "audio/mpeg";
    case "wav": return "audio/wav";
    case "ogg": return "audio/ogg";
    case "opus": return "audio/ogg; codecs=opus";
    default: return `audio/${format}`;
  }
}
