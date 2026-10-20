import { describe, expect, it } from 'vitest';
import { createIdempotencySlot } from '../../mobile/src/api/idempotency';
import { compareFlashcardAnswer, normalizeFlashcardAnswer } from '@talkito/contracts';
import {
  FLASHCARD_ANSWER_MAX_LENGTH,
  advanceQueue,
  compareCardAnswer,
  createQueue,
  flashcardAnswerLocale,
  isFlashcardAutoForgot,
  rebuildFlashcardCombo,
  rebuildQueue,
  selectNext,
} from '../../mobile/src/features/flashcards/logic';

describe('mobile flashcard queue', () => {
  it('reapresenta respostas esquecidas até três vezes', () => {
    const queue = createQueue([{ id: 'a' }, { id: 'b' }]);
    const current = selectNext(queue, 0)!;
    const next = advanceQueue(queue, current, 'forgot', 1);
    expect(next).toContainEqual({ cardId: 'a', presentationNumber: 2, dueAfterIndex: 4 });
    expect(selectNext(next, 1)?.cardId).toBe('b');
  });

  it('aceita diferenças apenas de acento', () => {
    expect(compareCardAnswer('voce', 'você', [])).toBe('minor_error');
    expect(compareCardAnswer('hello', 'hi', ['hello'])).toBe('acceptable');
    expect(compareCardAnswer('bye', 'hello', [])).toBe('incorrect');
  });

  it('reconstrói a fila depois de desfazer a tentativa mais recente', () => {
    const cards = [{ id: 'a' }, { id: 'b' }];
    const rebuilt = rebuildQueue(cards, [{ cardId: 'a', presentationNumber: 1, rating: 'forgot' }]);
    expect(rebuilt.currentItem?.cardId).toBe('b');
    expect(rebuilt.queue).toContainEqual({ cardId: 'a', presentationNumber: 2, dueAfterIndex: 4 });
    expect(rebuildQueue(cards, []).currentItem?.cardId).toBe('a');
  });

  it('reuses flashcard attempt and completion ids across manual retries', () => {
    let sequence = 0;
    const attempts = createIdempotencySlot(() => `attempt-${++sequence}`);
    const completions = createIdempotencySlot(() => `completion-${++sequence}`);

    expect(attempts.get('session-1:card-a:1')).toBe('attempt-1');
    expect(attempts.get('session-1:card-a:1')).toBe('attempt-1');
    expect(completions.get('session-1')).toBe('completion-2');
    expect(completions.get('session-1')).toBe('completion-2');
  });

  it('keeps every frozen W card type editable with the correct dictation locale', () => {
    expect(FLASHCARD_ANSWER_MAX_LENGTH).toBe(300);
    expect(flashcardAnswerLocale('target_to_native', 'es')).toBe('pt-BR');
    expect(flashcardAnswerLocale('listening', 'fr')).toBe('pt-BR');
    expect(flashcardAnswerLocale('native_to_target', 'en')).toBe('en-US');
    expect(flashcardAnswerLocale('cloze', 'it')).toBe('it-IT');
  });

  it('rebuilds combo from persisted ratings after undo and preserves W auto-forgot feedback', () => {
    expect(rebuildFlashcardCombo([
      { rating: 'good' },
      { rating: 'easy' },
      { rating: 'forgot' },
      { rating: 'hard' },
    ])).toMatchObject({ streak: 1, maxStreak: 2 });
    expect(isFlashcardAutoForgot({ forgot: false, match: 'unknown' })).toBe(true);
    expect(isFlashcardAutoForgot({ forgot: false, match: 'minor_error' })).toBe(false);
  });

  it('shares W normalization for apostrophes, CJK/Indic punctuation, articles and accents', () => {
    expect(normalizeFlashcardAnswer('。L’Amour！')).toBe("l'amour");
    expect(normalizeFlashcardAnswer('। घर ॥')).toBe('घर');
    expect(compareFlashcardAnswer('house', 'the house')).toBe('minor_error');
    expect(compareFlashcardAnswer('si', 'sí')).toBe('minor_error');
    expect(compareFlashcardAnswer('qué tal', 'cómo estás', ['¿Qué tal?'])).toBe('acceptable');
  });
});
