import { describe, expect, it } from 'vitest';
import {
  advanceFlashcardQueue,
  detectHuntWords,
  rebuildFlashcardQueue,
  validateConversationGoal,
} from '@talkito/contracts';

describe('shared web and mobile contracts', () => {
  it('detects a persisted hunt-word form without partial-word false positives', () => {
    const words = [{ wordId: 'w1', lemma: 'run', translation: 'correr', forms: ['running'] }];
    expect(detectHuntWords('I am running today.', words)).toEqual(words);
    expect(detectHuntWords('The runway is open.', words)).toEqual([]);
  });

  it('rebuilds the adaptive queue from persisted attempts', () => {
    const rebuilt = rebuildFlashcardQueue(
      [{ id: 'a', type: 'target_to_native' }, { id: 'b', type: 'target_to_native' }],
      [{ cardId: 'a', presentationNumber: 1, rating: 'forgot' }],
    );
    expect(rebuilt.currentItem?.cardId).toBe('b');
    expect(rebuilt.queue).toContainEqual({ cardId: 'a', presentationNumber: 2, dueAfterIndex: 4 });
  });

  it('advances a resumed queue when the current item was deserialized separately', () => {
    const queue = [{ cardId: 'a', presentationNumber: 1, dueAfterIndex: 0 }];
    const current = { ...queue[0] };

    expect(advanceFlashcardQueue(queue, current, 'good', 1)).toEqual([]);
  });

  it('normalizes optional conversation goals consistently', () => {
    expect(validateConversationGoal(false, '')).toEqual({ valid: true, value: 0 });
    expect(validateConversationGoal(true, '5')).toEqual({ valid: true, value: 5 });
    expect(validateConversationGoal(true, '5.5').valid).toBe(false);
    expect(validateConversationGoal(true, '51').valid).toBe(false);
  });
});
