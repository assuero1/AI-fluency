import { apiRequest } from '@/api/client';
import { createSpeechClient, normalizeSpeechUrl, asSpeechResponse, type SpeechClientTransport } from '@/api/speech-client';
import { learningScopeController, type LearningScope } from '@/api/query-keys';
import { audioCoordinator } from '@/audio/AudioCoordinator';
import { mobileSpeechCache } from '@/audio/SpeechCache';
import { stopAllSegmentedSpeech } from '@/audio/SegmentedSpeechPlayer';
import { interruptSpeechGeneration, runSpeechGeneration, speechGenerationCoordinator } from '@/audio/speech-generation';

export { createSpeechClient, normalizeSpeechUrl } from '@/api/speech-client';

type SpeechResponse = { ok: true; audioUrl: string; languageCode: string };
let configuredVoice = 'default';
let configuredFormat = 'default';

function apiBaseUrl() {
  const value = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!value) throw new Error('O serviço do Talkito não está configurado.');
  return value;
}

const defaultTransport: SpeechClientTransport = (path, body, signal) => apiRequest<unknown>(path, {
  method: 'POST', body: JSON.stringify(body), signal,
});

export function requestCaptionedSpeech(input: {
  text: string;
  languageCode: string;
  scope?: LearningScope | null;
  signal?: AbortSignal;
  voice?: string;
  format?: string;
}) {
  const scope = input.scope ?? learningScopeController.getSnapshot().scope;
  if (!scope) throw new Error('O perfil de aprendizagem ainda não está disponível.');
  return createSpeechClient({ transport: defaultTransport, baseUrl: apiBaseUrl(), cache: mobileSpeechCache }).request({
    ...input,
    scope,
    voice: input.voice ?? configuredVoice,
    format: input.format ?? configuredFormat,
  });
}

export function configureSpeechCache(configuration: { voice: string; format: string }) {
  if (configuration.voice === configuredVoice && configuration.format === configuredFormat) return;
  configuredVoice = configuration.voice;
  configuredFormat = configuration.format;
  mobileSpeechCache.invalidateConfiguration(configuration);
}

export function clearSpeechCacheForScope(scope: { userId: string; profileId?: string }) {
  mobileSpeechCache.invalidateScope(scope);
}

export async function synthesizeSpeech(input: {
  text: string;
  languageCode: string;
  accessToken: string;
  signal?: AbortSignal;
}): Promise<SpeechResponse> {
  const body = asSpeechResponse(await defaultTransport('/api/voice/synthesize', {
    text: input.text,
    languageCode: input.languageCode,
  }, input.signal));
  return {
    ok: true,
    audioUrl: normalizeSpeechUrl(body.audioUrl, apiBaseUrl()),
    languageCode: typeof body.languageCode === 'string' ? body.languageCode : input.languageCode,
  };
}

export function playSynthesizedSpeech(input: {
  text: string;
  languageCode: string;
  accessToken: string;
  rate: number;
  ownerId?: string;
}) {
  const ownerId = input.ownerId ?? 'global-speech';
  const releasePriority = audioCoordinator.reserveSpeech(ownerId);
  return runSpeechGeneration(
    speechGenerationCoordinator,
    ownerId,
    (signal) => synthesizeSpeech({ ...input, signal }),
    (speech, signal) => {
      return audioCoordinator.play(speech.audioUrl, input.rate, {
        Authorization: `Bearer ${input.accessToken}`,
      }, ownerId, signal, 0, undefined, releasePriority);
    },
  ).finally(releasePriority);
}

export function playReviewSpeech(input: {
  text: string;
  languageCode: string;
  scope: LearningScope;
  accessToken: string;
  rate: number;
  ownerId: string;
}) {
  const releasePriority = audioCoordinator.reserveSpeech(input.ownerId);
  return runSpeechGeneration(
    speechGenerationCoordinator,
    input.ownerId,
    (signal) => requestCaptionedSpeech({
      text: input.text,
      languageCode: input.languageCode,
      scope: input.scope,
      signal,
    }),
    (part, signal) => audioCoordinator.play(
      part.audioUrl,
      input.rate,
      { Authorization: `Bearer ${input.accessToken}` },
      input.ownerId,
      signal,
      0,
      undefined,
      releasePriority,
      process.env.EXPO_PUBLIC_NATIVE_VOICE_QUEUE === '0' ? undefined : { part, sentenceIndex: 0 },
    ),
  ).finally(releasePriority);
}

export function interruptSynthesizedSpeech() {
  interruptSpeechGeneration(speechGenerationCoordinator, () => {
    void Promise.all([audioCoordinator.stop(), stopAllSegmentedSpeech()]);
  });
}
