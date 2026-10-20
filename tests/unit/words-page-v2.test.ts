import { describe, expect, it, vi } from 'vitest';

import { createSupabaseTeableClient } from '@/lib/supabase/client';
import { fetchWordsPageV2, normalizeWordsPageQuery, type WordsPageV2Payload } from '@/lib/learning/words-page-v2';

function payload(totalFiltered: number, page: number, words: Array<{ id: string; lastUsedAt: string }>): WordsPageV2Payload {
  return {
    page,
    totalPages: Math.max(1, Math.ceil(totalFiltered / 20)),
    totalFiltered,
    words: words.map(({ id, lastUsedAt }) => ({
      id, displayText: id, lemma: id, translation: `pt-${id}`, partOfSpeech: '', totalUses: 0,
      familiarityScore: 0, firstUsedAt: lastUsedAt, lastUsedAt, reviewDueAt: '', reviewIntervalDays: 0,
      reviewEase: 0, reviewStreak: 0, lapseCount: 0, lastReviewedAt: '', lastRating: '',
      averageResponseTimeMs: 0, reviewState: 'new', reviewVersion: '', occurrenceCount: 0,
      correctionCount: 0, needsReview: false, correctUses: 0, conversationCount: 0,
      strengthScore: 0, strengthLevel: 'new',
    })),
    summary: {
      totalWords: totalFiltered, totalUses: 0, weeklyNew: 0, toReview: 0, correctedWords: 0,
      newWords: totalFiltered, learningWords: 0, reviewWords: 0, difficultWords: 0,
      strongWords: 0, unusedWords: totalFiltered,
    },
    dailyQueue: { dueCount: 0, newCount: 0, sessionCardCount: 0, remainingCount: 0, newAvailable: 0, introducedToday: 0, quota: 10, estimatedMinutes: 0, difficultCount: 0 },
  };
}

describe('words page v2 datasource boundary', () => {
  it.each([
    ['  Ação  ', 'acao'],
    ['100%_\\literal', '100%_\\literal'],
    ['x'.repeat(81), 'x'.repeat(80)],
    ['', ''],
  ])('normalizes %j to a literal-compatible query', (raw, expected) => {
    expect(normalizeWordsPageQuery(raw)).toBe(expected);
  });

  it.each([0, 1, 20, 21, 45, 1_000, 10_000])('transfers at most 20 rows for a %i-row scope through one RPC', async (size) => {
    const source = Array.from({ length: size }, (_, index) => ({ id: `word-${String(index).padStart(5, '0')}`, lastUsedAt: new Date(1_800_000_000_000 - index).toISOString() }));
    const rpc = vi.fn(async (_name: string, args: { p_page: number; p_page_size: number }) => {
      const page = Math.min(Math.max(1, args.p_page), Math.max(1, Math.ceil(size / args.p_page_size)));
      const rows = source.slice((page - 1) * args.p_page_size, page * args.p_page_size);
      return { data: payload(size, page, rows), error: null };
    });
    const from = vi.fn(() => { throw new Error('full table reads are forbidden for a normal words page'); });
    const client = createSupabaseTeableClient({ rpc, from } as never);

    const result = await fetchWordsPageV2({ profileId: 'profile-a', filter: 'all', query: '', page: 500 }, client);

    expect(result.words.length).toBeLessThanOrEqual(20);
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('get_words_page_v2', expect.objectContaining({ p_page_size: 20 }));
    expect(rpc.mock.calls[0]?.[1]).not.toHaveProperty('p_user_id');
    expect(from).not.toHaveBeenCalled();
  });

  it('preserves stable server order for timestamp ties without client sorting', async () => {
    const tied = [
      { id: 'word-a', lastUsedAt: '2026-09-13T10:00:00.000Z' },
      { id: 'word-b', lastUsedAt: '2026-09-13T10:00:00.000Z' },
      { id: 'word-c', lastUsedAt: '2026-09-12T10:00:00.000Z' },
    ];
    const rpc = vi.fn(async () => ({ data: payload(3, 1, tied), error: null }));
    const client = createSupabaseTeableClient({ rpc, from: vi.fn() } as never);

    const result = await fetchWordsPageV2({ profileId: 'profile-a', filter: 'recent', query: 'ação', page: 1 }, client);

    expect(result.words.map((word) => word.id)).toEqual(['word-a', 'word-b', 'word-c']);
    expect(rpc).toHaveBeenCalledWith('get_words_page_v2', {
      p_language_profile_id: 'profile-a', p_filter: 'recent', p_query: 'acao', p_page: 1, p_page_size: 20,
    });
  });

  it('rejects a datasource that disguises a full read as one page', async () => {
    const tooMany = Array.from({ length: 21 }, (_, index) => ({ id: `word-${index}`, lastUsedAt: '2026-09-13T10:00:00.000Z' }));
    const client = createSupabaseTeableClient({
      rpc: vi.fn(async () => ({ data: payload(21, 1, tooMany), error: null })),
      from: vi.fn(),
    } as never);

    await expect(fetchWordsPageV2({ profileId: 'profile-a', filter: 'all', query: '', page: 1 }, client))
      .rejects.toThrow(/more than 20/i);
  });

  it('returns one internally consistent snapshot while writes happen around the request', async () => {
    let revision = 1;
    const rpc = vi.fn(async () => {
      const captured = revision;
      await Promise.resolve();
      revision = 2;
      return { data: { ...payload(21, 1, Array.from({ length: 20 }, (_, index) => ({ id: `r${captured}-${index}`, lastUsedAt: '2026-09-13T10:00:00.000Z' }))), revision: captured }, error: null };
    });
    const client = createSupabaseTeableClient({ rpc, from: vi.fn() } as never);

    const result = await fetchWordsPageV2({ profileId: 'profile-a', filter: 'all', query: '', page: 1 }, client);

    expect(result.words).toHaveLength(20);
    expect(result.words.every((word) => word.id.startsWith('r1-'))).toBe(true);
    expect(result.revision).toBe(1);
  });
});
