import type { CaptionedSpeech, WordTimestamp } from '@talkito/contracts';

import { SpeechCache } from '../audio/SpeechCache';

export type SpeechScope = { userId: string; profileId: string };
type CaptionedResponse = { ok?: boolean; audioUrl?: string; languageCode?: string; words?: unknown; error?: string };
export type SpeechClientTransport = (path: string, body: unknown, signal?: AbortSignal) => Promise<unknown>;

export function normalizeSpeechUrl(url: string, baseUrl: string) {
  return new URL(url, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
}

export function createSpeechClient(options: {
  transport: SpeechClientTransport;
  baseUrl: string;
  cache?: SpeechCache<CaptionedSpeech>;
}) {
  const cache = options.cache ?? new SpeechCache<CaptionedSpeech>({ maxEntries: 40 });
  return {
    request(input: {
      text: string;
      languageCode: string;
      scope: SpeechScope;
      signal?: AbortSignal;
      voice?: string;
      format?: string;
    }) {
      const voice = input.voice ?? 'default';
      const format = input.format ?? 'default';
      return cache.getOrCreate({ scope: input.scope, languageCode: input.languageCode, voice, format, text: input.text }, async (sharedSignal) => {
        const body = { text: input.text, languageCode: input.languageCode };
        try {
          const captioned = asSpeechResponse(await options.transport('/api/voice/captioned', body, sharedSignal));
          return { audioUrl: normalizeSpeechUrl(captioned.audioUrl, options.baseUrl), words: normalizeWords(captioned.words) };
        } catch (captioningError) {
          if (!canFallbackFromCaptioning(captioningError, sharedSignal)) throw captioningError;
          const fallback = asSpeechResponse(await options.transport('/api/voice/synthesize', body, sharedSignal));
          return { audioUrl: normalizeSpeechUrl(fallback.audioUrl, options.baseUrl), words: [] };
        }
      }, input.signal);
    },
    cache,
  };
}

function canFallbackFromCaptioning(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted) return false;
  const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : undefined;
  return status === undefined || status === 408 || status === 425 || status === 429 || status >= 500;
}

export function asSpeechResponse(value: unknown): CaptionedResponse & { ok: true; audioUrl: string } {
  const body = value as CaptionedResponse | null;
  if (!body || body.ok !== true || typeof body.audioUrl !== 'string' || !body.audioUrl.trim()) {
    throw new Error(body?.error || 'Não foi possível gerar o áudio.');
  }
  return body as CaptionedResponse & { ok: true; audioUrl: string };
}

function normalizeWords(value: unknown): WordTimestamp[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is WordTimestamp => {
    if (!item || typeof item !== 'object') return false;
    const word = item as Partial<WordTimestamp>;
    return typeof word.word === 'string'
      && typeof word.start_time === 'number' && Number.isFinite(word.start_time)
      && typeof word.end_time === 'number' && Number.isFinite(word.end_time)
      && word.start_time >= 0 && word.end_time > word.start_time;
  });
}
