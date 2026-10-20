import { describe, expect, it } from 'vitest';
import { resolveSpeechLocale } from '../../mobile/src/speech/speech-locale';

describe('speech locale selection', () => {
  it('resolves an unregionalized Spanish lesson to the native supported identifier', () => {
    expect(resolveSpeechLocale('es', ['en-US', 'es-ES'])).toBe('es-ES');
  });
  it('preserves the device spelling of equivalent regional identifiers', () => {
    expect(resolveSpeechLocale('es-ES', ['es_ES', 'es-MX'])).toBe('es_ES');
  });
  it('uses another supported region of the same language when necessary', () => {
    expect(resolveSpeechLocale('es-ES', ['en-US', 'es-MX'])).toBe('es-MX');
  });
  it('does not substitute a different language', () => {
    expect(resolveSpeechLocale('es', ['en-US', 'pt-BR'])).toBeNull();
  });
});

it('uses the captured native language for translation answers', async () => {
  const { flashcardAnswerLocale } = await import('../../mobile/src/features/flashcards/logic');
  expect(flashcardAnswerLocale('listening','ja','es')).toBe('es-ES');
  expect(flashcardAnswerLocale('target_to_native','hi','en')).toBe('en-US');
  expect(flashcardAnswerLocale('cloze','ja','es')).toBe('ja-JP');
});
