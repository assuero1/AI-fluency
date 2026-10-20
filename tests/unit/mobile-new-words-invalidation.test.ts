import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { learningKeys, type LearningScope } from '../../mobile/src/api/query-keys';
import { invalidateNewWordsAbandonOutcome } from '../../mobile/src/features/words/new-words-outcome';

describe('new words partial abandon cache boundary', () => {
  it('invalidates all training domains and only the affected word details through a real QueryClient', async () => {
    const client = new QueryClient();
    const invalidations = vi.spyOn(client, 'invalidateQueries');
    const scope: LearningScope = { userId: 'user-1', profileId: 'profile-1' };
    const affected = 'word-answered';
    const untouched = 'word-pending';
    const keys = [
      learningKeys.home(scope), learningKeys.queue(scope), learningKeys.words(scope, 'all', '', 1),
      learningKeys.newWords(scope), learningKeys.flashcards(scope), learningKeys.progress(scope),
      learningKeys.calendar(scope, '2026-09'), learningKeys.achievements(scope),
      learningKeys.word(scope, affected), learningKeys.word(scope, untouched),
    ];
    keys.forEach((key) => client.setQueryData(key, 'cached'));

    await invalidateNewWordsAbandonOutcome(client, scope, {
      answeredSentenceIds: ['sentence-1'],
      sentences: [
        { id: 'sentence-1', targetWordId: affected },
        { id: 'sentence-2', targetWordId: untouched },
      ],
    });

    for (const key of keys.slice(0, 9)) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(invalidations).toHaveBeenCalledWith(expect.objectContaining({ queryKey: learningKeys.word(scope, affected) }));
    expect(invalidations).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: learningKeys.word(scope, untouched) }));
  });
});
