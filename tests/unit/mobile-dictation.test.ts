import { describe, expect, it } from 'vitest';
import { createDictationTranscript, dictationOptions } from '../../mobile/src/speech/dictation';

describe('mobile dictation', () => {
  it('keeps a five-second pause and requests punctuation with segmented Android recognition', () => {
    const options = dictationOptions('en', 'android', 36, ['en-US']);
    expect(options.lang).toBe('en-US');
    expect(options.requiresOnDeviceRecognition).toBe(true);
    expect(options.addsPunctuation).toBe(true);
    expect(options.continuous).toBe(true);
    expect(options.androidIntentOptions?.EXTRA_SEGMENTED_SESSION).toBeUndefined();
    expect(options.androidIntentOptions).toMatchObject({
      EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 5000,
      EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 5000,
      EXTRA_HIDE_PARTIAL_TRAILING_PUNCTUATION: true,
    });
  });

  it('uses network recognition if the requested language is not installed', () => {
    const options = dictationOptions('ja', 'android', 36, ['en-US']);
    expect(options.lang).toBe('ja-JP');
    expect(options.requiresOnDeviceRecognition).toBeUndefined();
    expect(dictationOptions('en', 'android', 32).androidIntentOptions?.EXTRA_SEGMENTED_SESSION).toBeUndefined();
  });

  it('enables iOS punctuation without Android options', () => {
    const options = dictationOptions('es-ES', 'ios');
    expect(options.addsPunctuation).toBe(true);
    expect(options.androidIntentOptions).toBeUndefined();
    expect(options.requiresOnDeviceRecognition).toBeUndefined();
  });

  it('replaces interim text, keeps completed segments and preserves automatic punctuation', () => {
    const transcript = createDictationTranscript();
    transcript.begin('Hello!');
    expect(transcript.result('How', false)).toBe('Hello! How');
    expect(transcript.result('How are you', false)).toBe('Hello! How are you');
    expect(transcript.result('How are you?', true)).toBe('Hello! How are you?');
    expect(transcript.result('Well I', false)).toBe('Hello! How are you? Well I');
    expect(transcript.result('Well, I am fine.', true)).toBe('Hello! How are you? Well, I am fine.');
    transcript.begin('New draft');
    expect(transcript.result('thanks', true)).toBe('New draft thanks');
  });
});
