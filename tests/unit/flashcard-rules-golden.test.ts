import { describe, expect, it } from 'vitest';
import { advanceFlashcardQueue, createFlashcardQueue, FLASHCARD_ACHIEVEMENT_THRESHOLDS, FLASHCARD_LEARNING_STEPS_DAYS, FLASHCARD_QUEST_CATALOG, FLASHCARD_RULESET_VERSION, selectNextQueueItem, type QueueItem, type RecallRating } from '@talkito/contracts';
import { calculateAdaptiveReview } from '../../lib/learning/spaced-repetition';

describe('flashcard shared rules golden vectors', () => {
  it('freezes the ruleset and complete effect catalogs consumed by SQL', () => {
    expect(FLASHCARD_RULESET_VERSION).toBe('flashcards-v3');
    expect(FLASHCARD_LEARNING_STEPS_DAYS).toEqual([1, 3]);
    expect(FLASHCARD_QUEST_CATALOG.map((quest) => quest.key)).toEqual([
      'finish_conversation', 'finish_training', 'sharp_training', 'learn_words', 'practice_minutes', 'clear_queue',
    ]);
    expect(Object.keys(FLASHCARD_ACHIEVEMENT_THRESHOLDS)).toEqual([
      'first_conversation', 'conversations_10', 'conversations_50', 'words_25', 'words_200', 'consolidated_50',
      'streak_3', 'streak_7', 'streak_30', 'training_score_90', 'new_words_25', 'senses_5', 'comeback_days',
    ]);
  });

  it('matches the executable SQL hard and ordered-fold vectors', () => {
    const state = { familiarity_score: 4, review_interval_days: 1, review_ease: 2.3, review_streak: 0, lapse_count: 0, learning_step: 0, review_state: 'learning' as const };
    const hard = calculateAdaptiveReview(state, [{ rating: 'hard', responseTimeMs: 2400, cardType: 'native_to_target' }], new Date('2026-09-12T12:00:00Z'), 'UTC', 'golden-word');
    expect(hard).toMatchObject({ familiarityScore: 3.5, reviewEase: 2.22, learningStep: 0, reviewIntervalDays: 1, averageResponseTimeMs: 2400, reviewState: 'learning' });
    const folded = calculateAdaptiveReview(state, [
      { rating: 'hard', responseTimeMs: 2400, cardType: 'native_to_target' },
      { rating: 'good', responseTimeMs: 2000, cardType: 'native_to_target' },
    ], new Date('2026-09-12T12:00:00Z'), 'UTC', 'golden-word');
    expect(folded).toMatchObject({ familiarityScore: 4.5, reviewEase: 2.22, learningStep: 1, averageResponseTimeMs: 2200, lastRating: 'good' });
  });

  it('keeps a randomized SQL-spec queue selector in parity with the shared stable selector', () => {
    const selectSqlSpec = (queue: QueueItem[], completed: number) => queue
      .map((item, seq) => ({ item, seq }))
      .sort((left, right) => {
        const leftEligible = left.item.dueAfterIndex <= completed;
        const rightEligible = right.item.dueAfterIndex <= completed;
        if (leftEligible !== rightEligible) return leftEligible ? -1 : 1;
        if (leftEligible) return right.item.dueAfterIndex - left.item.dueAfterIndex || left.seq - right.seq;
        return left.item.dueAfterIndex - right.item.dueAfterIndex
          || left.item.presentationNumber - right.item.presentationNumber
          || left.seq - right.seq;
      })[0]?.item ?? null;

    let seed = 0x9e3779b9;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x1_0000_0000);
    const ratings: RecallRating[] = ['forgot', 'hard', 'good', 'easy'];
    for (let run = 0; run < 200; run += 1) {
      let queue = createFlashcardQueue(Array.from({ length: 1 + Math.floor(random() * 8) }, (_, id) => ({ id: String(id) })));
      for (let completed = 0; completed < 24 && queue.length; completed += 1) {
        const expected = selectNextQueueItem(queue, completed);
        expect(selectSqlSpec(queue, completed)).toEqual(expected);
        queue = advanceFlashcardQueue(queue, expected!, ratings[Math.floor(random() * ratings.length)], completed + 1);
      }
    }
  });
});
