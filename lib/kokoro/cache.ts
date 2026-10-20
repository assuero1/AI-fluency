import "server-only";

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { splitIntoSentences } from "@/lib/learning/sentences";
import { getDeepInfraConfig } from "@/lib/tts/deepinfra/config";
import { getDeepInfraKokoroConfig } from "@/lib/tts/deepinfra-kokoro/config";
import { getDeepInfraOpenRouterFallback } from "@/lib/tts/deepinfra-kokoro/fallback";
import { getOpenRouterTTSConfig } from "@/lib/tts/openrouter/config";
import { sanitizeTextForChatterbox } from "@/lib/tts/deepinfra/client";
import { getActiveTTSProvider } from "@/lib/tts/factory";
import type { TTSProviderType, SynthesisRequestOptions } from "@/lib/tts/types";
import { needsBufferedKokoroNormalization, normalizeKokoroAudio } from "./audio-integrity";
import { KokoroRequestError, type WordTimestamp } from "./client";
import { getKokoroConfig } from "./config";
import { resolveSynthesisRequest, SynthesisValidationError } from "./validation";
import { normalizeSpeechLanguage } from "./voices";

type CachedAudioMetadata = {
  id: string;
  fileName: string;
  contentType: string;
  outputFormat: string;
  voice: string;
  speed: number;
  createdAt: string;
  bytes: number;
  words?: WordTimestamp[];
  fallbackUsed?: boolean;
};

type CachedSpeech = {
  audioId: string;
  audioUrl: string;
  contentType: string;
  outputFormat: string;
  voice: string;
  cached: boolean;
  words?: WordTimestamp[];
};

type CaptionedSpeechResult = CachedSpeech & { words: WordTimestamp[] };

type PendingSpeech = {
  id: string;
  text: string;
  voice: string;
  outputFormat: string;
  speed: number;
  languageCode?: string;
  expiresAt: number;
};

const inFlight = new Map<string, Promise<CachedSpeech>>();
const captionedInFlight = new Map<string, Promise<CaptionedSpeechResult>>();
const pendingSpeech = new Map<string, PendingSpeech>();
let lastPendingPruneAt = 0;

const supportedSpeechLanguages = new Set(["en", "es", "fr", "it", "pt", "ja", "zh", "hi"]);

export async function warmKokoroLanguage(languageCode: string | undefined) {
  const provider = getActiveTTSProvider();
  if (!provider.isConfigured()) return;
  const language = normalizeSpeechLanguage(languageCode);
  const greetings: Record<string, string> = {
    en: "Hello!",
    es: "¡Hola!",
    fr: "Bonjour !",
    it: "Ciao!",
    pt: "Olá!",
    ja: "こんにちは！",
    zh: "你好！",
    hi: "नमस्ते!"
  };
  const voice = provider.resolveVoice(language);
  await getOrCreateCachedSpeech(greetings[language] ?? greetings.en, {
    voice,
    format: provider.getOutputFormat(),
    speed: provider.getSpeed(),
    languageCode: language
  });
}

/**
 * Pré-sintetiza os segmentos legendados de uma mensagem da IA assim que ela é
 * criada. O preload do cliente encontra o cache quente (ou se junta à síntese
 * em andamento via captionedInFlight) em vez de começar o provedor do zero.
 * A primeira frase aquece sozinha (é a que o autoplay do mobile espera) e o
 * restante da mensagem roda em paralelo com concorrência 3 — síntese serial
 * por frase deixava buracos de "Preparando voz…" entre as frases.
 */
export async function warmCaptionedMessage(text: string, languageCode: string | undefined) {
  const provider = getActiveTTSProvider();
  if (!provider.isConfigured()) return;
  // Espelha a seleção de voz da rota /api/voice/captioned, senão o audioId
  // aquecido não bate com o que o cliente vai pedir.
  const requested = normalizeSpeechLanguage(languageCode);
  const speechLanguage = supportedSpeechLanguages.has(requested) ? requested : "en";
  const voice = provider.resolveVoice(speechLanguage);
  const options = {
    voice, format: provider.getOutputFormat(), speed: provider.getSpeed(), languageCode: speechLanguage
  };
  // Só a mensagem recém-criada entra aqui; o histórico nunca é aquecido.
  const [first, ...rest] = splitIntoSentences(text);
  if (first !== undefined) {
    await prepareCaptionedSpeech(first, options).catch(() => undefined);
  }
  const queue = rest;
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (;;) {
      const segment = queue.shift();
      if (segment === undefined) break;
      await prepareCaptionedSpeech(segment, options).catch(() => undefined);
    }
  });
  await Promise.all(workers);
}

/**
 * Pré-sintetiza textos no cache (best-effort): concorrência 3 e erros
 * engolidos por item. Espelha a seleção de voz da rota /api/voice/synthesize,
 * senão o audioId aquecido não bate com o que o cliente vai pedir.
 */
export async function warmCachedSpeech(texts: string[], languageCode: string | undefined) {
  if (!texts.length) return;
  const provider = getActiveTTSProvider();
  if (!provider.isConfigured()) return;
  const requested = normalizeSpeechLanguage(languageCode);
  const speechLanguage = supportedSpeechLanguages.has(requested) ? requested : "en";
  const voice = provider.resolveVoice(speechLanguage);
  const queue = [...texts];
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const text = queue.shift();
      if (text === undefined) break;
      await getOrCreateCachedSpeech(text, {
        voice,
        format: provider.getOutputFormat(),
        speed: provider.getSpeed(),
        languageCode: speechLanguage
      }).catch(() => undefined);
    }
  });
  await Promise.all(workers);
}

export async function prepareCachedSpeech(input: string, options?: SynthesisRequestOptions): Promise<CachedSpeech> {
  const provider = getActiveTTSProvider();
  const config = provider.getSynthesisConfig();
  const cacheConfig = getKokoroConfig();
  let request: ReturnType<typeof resolveSynthesisRequest>;
  try {
    request = resolveSynthesisRequest(input, options, config);
  } catch (error) {
    if (error instanceof SynthesisValidationError) throw new KokoroRequestError(error.message, error.status);
    throw error;
  }
  const audioId = createAudioId(request.text, request.voice, request.outputFormat, request.speed, provider.type, request.languageCode);
  const cached = await getCachedSpeech(audioId);
  if (cached) return { ...cached, cached: true };

  const now = Date.now();
  for (const [id, pending] of pendingSpeech) {
    if (pending.expiresAt <= now) pendingSpeech.delete(id);
  }
  const pending = { id: audioId, ...request, expiresAt: now + 5 * 60 * 1000 };
  pendingSpeech.set(audioId, pending);
  await mkdir(cacheConfig.cacheDir, { recursive: true });
  await writeFile(path.join(cacheConfig.cacheDir, `${audioId}.pending.json`), JSON.stringify(pending), { mode: 0o600 });
  if (now - lastPendingPruneAt > 60_000) {
    lastPendingPruneAt = now;
    void prunePendingSpeech(cacheConfig.cacheDir, now).catch(() => undefined);
  }
  return {
    audioId,
    audioUrl: `/api/voice/${audioId}`,
    contentType: contentTypeFor(request.outputFormat),
    outputFormat: request.outputFormat,
    voice: request.voice,
    cached: false
  };
}

export async function prepareCaptionedSpeech(input: string, options?: SynthesisRequestOptions): Promise<CaptionedSpeechResult> {
  const provider = getActiveTTSProvider();
  // Alguns provedores externos repetem o áudio sem alterar o contrato de
  // legendas e não vale a pena disparar uma nova síntese sem necessidade.
  if (!provider.descriptor.capabilities.supportsWordTimestamps) {
    const result = await getOrCreateCachedSpeech(input, options);
    return { ...result, words: result.words ?? [] };
  }
  const config = provider.getSynthesisConfig();
  const cacheConfig = getKokoroConfig();
  let request: ReturnType<typeof resolveSynthesisRequest>;
  try {
    request = resolveSynthesisRequest(input, options, config);
  } catch (error) {
    if (error instanceof SynthesisValidationError) throw new KokoroRequestError(error.message, error.status);
    throw error;
  }
  const audioId = createAudioId(request.text, request.voice, request.outputFormat, request.speed, provider.type, request.languageCode);

  const cacheStartedAt = Date.now();
  const cached = await getCachedSpeech(audioId);
  if (cached) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[captioned] hit ${audioId.slice(0, 8)} (${Date.now() - cacheStartedAt}ms)`);
    }
    const metadata = await readMetadata(cacheConfig.cacheDir, audioId);
    return { ...cached, words: metadata?.words ?? [], cached: true };
  }
  if (process.env.NODE_ENV !== "production") {
    console.log(`[captioned] miss ${audioId.slice(0, 8)} "${request.text.slice(0, 48)}" → síntese`);
  }

  const existing = captionedInFlight.get(audioId);
  if (existing) return existing;

  const simpleInFlight = inFlight.get(audioId);
  if (simpleInFlight) {
    const simple = await simpleInFlight;
    return { ...simple, words: simple.words ?? [] };
  }

  const task = synthesizeCaptionedSpeech(request, audioId);
  captionedInFlight.set(audioId, task);
  try {
    return await task;
  } finally {
    captionedInFlight.delete(audioId);
  }
}

async function synthesizeCaptionedSpeech(
  request: { text: string; voice: string; outputFormat: string; speed: number; languageCode?: string },
  audioId: string
): Promise<CaptionedSpeechResult> {
  const provider = getActiveTTSProvider();
  const config = getKokoroConfig();
  const synthesisStartedAt = Date.now();
  const result = await provider.captionedSpeech(request.text, {
    voice: request.voice,
    format: request.outputFormat,
    speed: request.speed,
    languageCode: request.languageCode
  });
  if (process.env.NODE_ENV !== "production") {
    console.log(`[captioned] síntese ${audioId.slice(0, 8)} concluída (${Date.now() - synthesisStartedAt}ms, words=${result.words.length})`);
  }
  await mkdir(config.cacheDir, { recursive: true });
  const metadata: CachedAudioMetadata = {
    id: audioId,
    fileName: `${audioId}.${extensionFor(result.outputFormat, result.contentType)}`,
    contentType: result.contentType,
    outputFormat: result.outputFormat,
    voice: result.voice,
    speed: request.speed,
    createdAt: new Date().toISOString(),
    bytes: result.audioBuffer.byteLength,
    words: result.words,
    ...(result.fallbackUsed ? { fallbackUsed: true } : {})
  };
  const filePath = path.join(config.cacheDir, metadata.fileName);
  const metadataPath = path.join(config.cacheDir, `${audioId}.json`);
  const suffix = `${process.pid}-${Date.now()}`;
  await writeFile(`${filePath}.${suffix}.tmp`, result.audioBuffer);
  await rename(`${filePath}.${suffix}.tmp`, filePath);
  await writeFile(`${metadataPath}.${suffix}.tmp`, JSON.stringify(metadata));
  await rename(`${metadataPath}.${suffix}.tmp`, metadataPath);
  void pruneAudioCache(config.cacheDir, config.cacheMaxMb * 1024 * 1024, config.cacheMaxAgeDays).catch(() => undefined);

  return {
    audioId,
    audioUrl: `/api/voice/${audioId}`,
    contentType: metadata.contentType,
    outputFormat: metadata.outputFormat,
    voice: metadata.voice,
    cached: false,
    words: result.words
  };
}

export async function getOrCreateCachedSpeech(input: string, options?: SynthesisRequestOptions): Promise<CachedSpeech> {
  const provider = getActiveTTSProvider();
  const config = provider.getSynthesisConfig();
  let request: ReturnType<typeof resolveSynthesisRequest>;
  try {
    request = resolveSynthesisRequest(input, options, config);
  } catch (error) {
    if (error instanceof SynthesisValidationError) throw new KokoroRequestError(error.message, error.status);
    throw error;
  }
  const audioId = createAudioId(request.text, request.voice, request.outputFormat, request.speed, provider.type, request.languageCode);

  const cacheStartedAt = Date.now();
  const cached = await getCachedSpeech(audioId);
  if (cached) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[captioned] hit ${audioId.slice(0, 8)} (${Date.now() - cacheStartedAt}ms)`);
    }
    return { ...cached, cached: true };
  }
  if (process.env.NODE_ENV !== "production") {
    console.log(`[captioned] miss ${audioId.slice(0, 8)} "${request.text.slice(0, 48)}" → síntese`);
  }

  const current = inFlight.get(audioId);
  if (current) return current;

  const captionedTask = captionedInFlight.get(audioId);
  if (captionedTask) {
    const result = await captionedTask;
    return { ...result, cached: false };
  }

  const synthesisStartedAt = Date.now();
  const task = createCachedSpeech({ audioId, ...request });
  inFlight.set(audioId, task);
  try {
    const result = await task;
    if (process.env.NODE_ENV !== "production") {
      console.log(`[captioned] síntese ${audioId.slice(0, 8)} concluída (${Date.now() - synthesisStartedAt}ms)`);
    }
    return result;
  } finally {
    inFlight.delete(audioId);
  }
}

export async function getCachedSpeech(audioId: string): Promise<Omit<CachedSpeech, "cached"> | null> {
  if (!isAudioId(audioId)) return null;
  const { cacheDir } = getKokoroConfig();
  const metadata = await readMetadata(cacheDir, audioId);
  if (!metadata) return null;

  // Briefly reuse a fallback in the current session, then retry the preferred model.
  // Otherwise a temporary outage could pin its alternate voice in cache for weeks.
  if (metadata.fallbackUsed && Date.now() - Date.parse(metadata.createdAt) > 60_000) return null;

  const filePath = path.join(cacheDir, metadata.fileName);
  try {
    const info = await stat(filePath);
    const maxAgeMs = getKokoroConfig().cacheMaxAgeDays * 24 * 60 * 60 * 1000;
    if (Date.now() - info.mtimeMs > maxAgeMs) {
      await removeCachedFiles(cacheDir, metadata).catch(() => undefined);
      return null;
    }
    await utimes(filePath, new Date(), new Date()).catch(() => undefined);
    return {
      audioId,
      audioUrl: `/api/voice/${audioId}`,
      contentType: metadata.contentType,
      outputFormat: metadata.outputFormat,
      voice: metadata.voice,
      words: metadata.words
    };
  } catch {
    await rm(path.join(cacheDir, `${audioId}.json`), { force: true }).catch(() => undefined);
    return null;
  }
}

export async function readCachedAudio(audioId: string) {
  if (!isAudioId(audioId)) return null;
  const { cacheDir } = getKokoroConfig();
  const metadata = await readMetadata(cacheDir, audioId);
  if (!metadata) return null;
  const filePath = path.join(cacheDir, metadata.fileName);

  try {
    const info = await stat(filePath);
    const maxAgeMs = getKokoroConfig().cacheMaxAgeDays * 24 * 60 * 60 * 1000;
    if (Date.now() - info.mtimeMs > maxAgeMs) {
      await removeCachedFiles(cacheDir, metadata).catch(() => undefined);
      return null;
    }
    const storedAudio = await readFile(filePath);
    const normalized = normalizeKokoroAudio(storedAudio, metadata.contentType, metadata.outputFormat);
    await utimes(filePath, new Date(), new Date()).catch(() => undefined);
    return { audio: normalized.audio, contentType: normalized.contentType, fileName: metadata.fileName };
  } catch {
    return null;
  }
}

export async function streamPendingAudio(audioId: string) {
  if (!isAudioId(audioId)) return null;
  const { cacheDir } = getKokoroConfig();
  const pending = pendingSpeech.get(audioId) ?? await readPendingSpeech(cacheDir, audioId);
  if (!pending || pending.expiresAt <= Date.now()) {
    pendingSpeech.delete(audioId);
    await rm(path.join(cacheDir, `${audioId}.pending.json`), { force: true }).catch(() => undefined);
    return null;
  }

  const provider = getActiveTTSProvider();
  let result: {
    audioStream: ReadableStream<Uint8Array>;
    contentType: string;
    outputFormat: string;
    voice: string;
    speed?: number;
  };

  if (typeof provider.streamSpeech === "function") {
    result = await provider.streamSpeech(pending.text, {
      voice: pending.voice,
      format: pending.outputFormat,
      speed: pending.speed,
      languageCode: pending.languageCode
    });
  } else {
    const synthResult = await provider.synthesizeSpeech(pending.text, {
      voice: pending.voice,
      format: pending.outputFormat,
      speed: pending.speed,
      languageCode: pending.languageCode
    });
    result = {
      audioStream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(synthResult.audioBuffer));
          controller.close();
        }
      }),
      contentType: synthResult.contentType,
      outputFormat: synthResult.outputFormat,
      voice: synthResult.voice,
      speed: pending.speed
    };
  }

  let playbackSource = result.audioStream;
  let responseContentType = result.contentType;
  // Para Opus precisamos conhecer o último fluxo lógico antes de enviar bytes:
  // a VPS duplica a fala em fluxos Ogg encadeados até em textos curtos.
  if (provider.descriptor.capabilities.requiresBufferedNormalization && needsBufferedKokoroNormalization(result.contentType, result.outputFormat)) {
    const buffered = Buffer.from(await new Response(result.audioStream).arrayBuffer());
    const normalized = normalizeKokoroAudio(buffered, result.contentType, result.outputFormat);
    responseContentType = normalized.contentType;
    playbackSource = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(normalized.audio));
        controller.close();
      }
    });
  }

  // The pending record is dropped only after the provider accepted the request, so a
  // failed synthesis leaves the same audio URL retryable until it expires.
  pendingSpeech.delete(audioId);
  await rm(path.join(cacheDir, `${audioId}.pending.json`), { force: true }).catch(() => undefined);
  const [playbackStream, cacheStream] = playbackSource.tee();
  void persistStreamedAudio(audioId, pending, cacheStream, responseContentType).catch(() => undefined);
  return {
    audioStream: playbackStream,
    contentType: responseContentType,
    fileName: `${audioId}.${extensionFor(result.outputFormat, responseContentType)}`
  };
}

async function readPendingSpeech(cacheDir: string, audioId: string): Promise<PendingSpeech | null> {
  try {
    const parsed = JSON.parse(await readFile(path.join(cacheDir, `${audioId}.pending.json`), "utf8")) as PendingSpeech;
    const provider = getActiveTTSProvider();
    const config = provider.getSynthesisConfig();
    if (
      parsed.id !== audioId ||
      typeof parsed.text !== "string" ||
      parsed.text.length === 0 ||
      parsed.text.length > 1200 ||
      !config.allowedVoices.includes(parsed.voice) ||
      !config.allowedFormats.includes(parsed.outputFormat) ||
      !Number.isFinite(parsed.speed) ||
      parsed.speed < 0.25 ||
      parsed.speed > 4 ||
      !Number.isFinite(parsed.expiresAt)
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function prunePendingSpeech(cacheDir: string, now: number) {
  const files = await readdir(cacheDir, { withFileTypes: true }).catch(() => []);
  await Promise.all(files
    .filter((file) => file.isFile() && file.name.endsWith(".pending.json"))
    .map(async (file) => {
      const filePath = path.join(cacheDir, file.name);
      const info = await stat(filePath).catch(() => null);
      if (!info || now - info.mtimeMs > 5 * 60 * 1000) await rm(filePath, { force: true }).catch(() => undefined);
    }));
}

async function persistStreamedAudio(
  audioId: string,
  input: { voice: string; outputFormat: string; speed: number },
  stream: ReadableStream<Uint8Array>,
  contentType: string
) {
  const config = getKokoroConfig();
  const storedBuffer = Buffer.from(await new Response(stream).arrayBuffer());
  const normalized = normalizeKokoroAudio(storedBuffer, contentType, input.outputFormat);
  const audioBuffer = normalized.audio;
  await mkdir(config.cacheDir, { recursive: true });
  const metadata: CachedAudioMetadata = {
    id: audioId,
    fileName: `${audioId}.${extensionFor(input.outputFormat, normalized.contentType)}`,
    contentType: normalized.contentType,
    outputFormat: input.outputFormat,
    voice: input.voice,
    speed: input.speed,
    createdAt: new Date().toISOString(),
    bytes: audioBuffer.byteLength
  };
  const suffix = `${process.pid}-${Date.now()}`;
  const filePath = path.join(config.cacheDir, metadata.fileName);
  const metadataPath = path.join(config.cacheDir, `${audioId}.json`);
  await writeFile(`${filePath}.${suffix}.tmp`, audioBuffer);
  await rename(`${filePath}.${suffix}.tmp`, filePath);
  await writeFile(`${metadataPath}.${suffix}.tmp`, JSON.stringify(metadata));
  await rename(`${metadataPath}.${suffix}.tmp`, metadataPath);
  void pruneAudioCache(config.cacheDir, config.cacheMaxMb * 1024 * 1024, config.cacheMaxAgeDays).catch(() => undefined);
}

async function createCachedSpeech(input: { audioId: string; text: string; voice: string; outputFormat: string; speed: number; languageCode?: string }): Promise<CachedSpeech> {
  const provider = getActiveTTSProvider();
  const config = getKokoroConfig();
  await mkdir(config.cacheDir, { recursive: true });
  const result = await provider.synthesizeSpeech(input.text, {
    voice: input.voice,
    format: input.outputFormat,
    speed: input.speed,
    languageCode: input.languageCode
  });
  const extension = extensionFor(result.outputFormat, result.contentType);
  const metadata: CachedAudioMetadata = {
    id: input.audioId,
    fileName: `${input.audioId}.${extension}`,
    contentType: result.contentType,
    outputFormat: result.outputFormat,
    voice: result.voice,
    speed: input.speed,
    createdAt: new Date().toISOString(),
    bytes: result.audioBuffer.byteLength,
    words: result.words ?? [],
    ...(result.fallbackUsed ? { fallbackUsed: true } : {})
  };
  const filePath = path.join(config.cacheDir, metadata.fileName);
  const metadataPath = path.join(config.cacheDir, `${input.audioId}.json`);
  const suffix = `${process.pid}-${Date.now()}`;
  await writeFile(`${filePath}.${suffix}.tmp`, result.audioBuffer);
  await rename(`${filePath}.${suffix}.tmp`, filePath);
  await writeFile(`${metadataPath}.${suffix}.tmp`, JSON.stringify(metadata));
  await rename(`${metadataPath}.${suffix}.tmp`, metadataPath);
  void pruneAudioCache(config.cacheDir, config.cacheMaxMb * 1024 * 1024, config.cacheMaxAgeDays).catch(() => undefined);

  return {
    audioId: input.audioId,
    audioUrl: `/api/voice/${input.audioId}`,
    contentType: metadata.contentType,
    outputFormat: metadata.outputFormat,
    voice: metadata.voice,
    cached: false,
    words: metadata.words
  };
}

function normalizeAudioProviderForCache(provider: TTSProviderType | "kokoro" | "deepinfra" | "chatterbox") {
  const normalized = provider === "kokoro" ? "kokoro-vps" :
    provider === "deepinfra" || provider === "chatterbox" ? "deepinfra-chatterbox" : provider;
  return normalized;
}

export function createAudioId(text: string, voice: string, outputFormat: string, speed = 1, provider: TTSProviderType | "kokoro" | "deepinfra" | "chatterbox" = "kokoro-vps", languageCode?: string) {
  const providerType = normalizeAudioProviderForCache(provider);
  const normLang = normalizeSpeechLanguage(languageCode);
  const normalizedText = text.normalize("NFC");
  let payload: object;
  if (providerType === "kokoro-vps") {
    payload = {
      cacheVersion: "kokoro-vps-v1",
      provider: providerType,
      text: normalizedText,
      voice,
      outputFormat,
      speed
    };
  } else if (providerType === "deepinfra-chatterbox") {
    const config = getDeepInfraConfig();
    payload = {
      cacheVersion: "deepinfra-chatterbox-v1",
      provider: providerType,
      language: normLang,
      text: sanitizeTextForChatterbox(normalizedText, normLang),
      voice,
      outputFormat,
      speed,
      model: config.model,
      temperature: config.temperature,
      exaggeration: config.exaggeration,
      cfg: config.cfgWeight,
      customTemperature: config.hasCustomTemperature,
      customExaggeration: config.hasCustomExaggeration,
      customCfg: config.hasCustomCfgWeight,
      topP: config.topP,
      minP: config.minP,
      topK: config.topK,
      repetitionPenalty: config.repetitionPenalty,
      seed: config.seed,
      shortTemperature: config.shortTemperature,
      shortExaggeration: config.shortExaggeration,
      shortCfgWeight: config.shortCfgWeight
    };
  } else if (providerType === "openrouter") {
    payload = {
      cacheVersion: "openrouter-tts-v1", profile: getOpenRouterTTSConfig().fingerprint,
      provider: providerType, language: normLang, text: normalizedText, voice, outputFormat, speed
    };
  } else {
    const config = getDeepInfraKokoroConfig();
    payload = {
      cacheVersion: "deepinfra-kokoro-v3",
      ...(getDeepInfraOpenRouterFallback() ? { fallbackProfile: getDeepInfraOpenRouterFallback()!.fingerprint } : {}),
      provider: providerType,
      language: normLang,
      text: normalizedText,
      voice,
      outputFormat,
      speed,
      model: config.model,
      serviceTier: config.serviceTier
    };
  }

  return createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

async function readMetadata(cacheDir: string, audioId: string): Promise<CachedAudioMetadata | null> {
  try {
    const raw = await readFile(path.join(cacheDir, `${audioId}.json`), "utf8");
    const parsed = JSON.parse(raw) as CachedAudioMetadata;
    return isSafeMetadata(parsed, audioId) ? parsed : null;
  } catch {
    return null;
  }
}

async function pruneAudioCache(cacheDir: string, maxBytes: number, maxAgeDays: number) {
  const files = await readdir(cacheDir, { withFileTypes: true }).catch(() => []);
  const entries: Array<{ metadata: CachedAudioMetadata; mtimeMs: number }> = [];
  const now = Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    const audioId = file.name.slice(0, -5);
    const metadata = await readMetadata(cacheDir, audioId);
    if (!metadata) continue;
    const audioInfo = await stat(path.join(cacheDir, metadata.fileName)).catch(() => null);
    if (!audioInfo || now - audioInfo.mtimeMs > maxAgeMs) {
      await removeCachedFiles(cacheDir, metadata).catch(() => undefined);
      continue;
    }
    entries.push({ metadata, mtimeMs: audioInfo.mtimeMs });
  }

  let totalBytes = entries.reduce((sum, entry) => sum + entry.metadata.bytes, 0);
  for (const entry of entries.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (totalBytes <= maxBytes) break;
    await removeCachedFiles(cacheDir, entry.metadata).catch(() => undefined);
    totalBytes -= entry.metadata.bytes;
  }
}

async function removeCachedFiles(cacheDir: string, metadata: CachedAudioMetadata) {
  await Promise.all([
    rm(path.join(cacheDir, metadata.fileName), { force: true }),
    rm(path.join(cacheDir, `${metadata.id}.json`), { force: true })
  ]);
}

function extensionFor(outputFormat: string, contentType: string) {
  const fromFormat = outputFormat.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (["mp3", "wav", "opus", "aac", "m4a", "ogg"].includes(fromFormat)) return fromFormat;
  if (contentType.includes("mpeg")) return "mp3";
  if (contentType.includes("wav")) return "wav";
  if (contentType.includes("ogg")) return "ogg";
  return "audio";
}

function contentTypeFor(outputFormat: string) {
  if (outputFormat === "mp3") return "audio/mpeg";
  if (outputFormat === "wav") return "audio/wav";
  if (outputFormat === "opus" || outputFormat === "ogg") return "audio/ogg";
  return `audio/${outputFormat}`;
}

export function isAudioId(value: string) {
  return /^[a-f0-9]{64}$/.test(value);
}

function isSafeMetadata(value: unknown, audioId: string): value is CachedAudioMetadata {
  if (!value || typeof value !== "object") return false;
  const metadata = value as CachedAudioMetadata;
  if (metadata.id !== audioId || typeof metadata.fileName !== "string" || typeof metadata.contentType !== "string") return false;
  return metadata.fileName.startsWith(`${audioId}.`) && !metadata.fileName.includes("/") && !metadata.fileName.includes("\\");
}
