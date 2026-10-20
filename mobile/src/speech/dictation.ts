import type { ExpoSpeechRecognitionOptions } from 'expo-speech-recognition';
import { defaultSpeechLocale, resolveSpeechLocale } from './speech-locale';

export const DICTATION_PAUSE_MS = 5000;

export function dictationOptions(locale: string, platform: string, androidVersion = 0, installedLocales: readonly string[] = []): ExpoSpeechRecognitionOptions {
  const installedLocale = platform === 'android' && androidVersion >= 33
    ? resolveSpeechLocale(locale, installedLocales)
    : null;
  return {
    lang: installedLocale ?? defaultSpeechLocale(locale),
    interimResults: true,
    continuous: platform === 'android' && androidVersion >= 33,
    maxAlternatives: 1,
    addsPunctuation: true,
    ...(installedLocale ? { requiresOnDeviceRecognition: true } : {}),
    ...(platform === 'android' ? {
      androidIntentOptions: {
        // Continuous mode owns EXTRA_SEGMENTED_SESSION via its audio source.
        // Do not override it with a silence-based session that can end mid-dictation.
        ...(androidVersion >= 33 ? {
          EXTRA_HIDE_PARTIAL_TRAILING_PUNCTUATION: true,
        } : {}),
        EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: DICTATION_PAUSE_MS,
        EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: DICTATION_PAUSE_MS,
      },
    } : {}),
  };
}

/** Partial results replace the current segment; finalized segments accumulate. */
export function createDictationTranscript() {
  let committed = '';
  return {
    begin(prefix: string) { committed = prefix.trim(); },
    result(transcript: string, isFinal: boolean) {
      const text = [committed, transcript.trim()].filter(Boolean).join(' ');
      if (isFinal) committed = text;
      return text;
    },
  };
}
