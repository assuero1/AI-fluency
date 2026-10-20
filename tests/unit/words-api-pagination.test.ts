import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getWordsData } = vi.hoisted(() => ({ getWordsData: vi.fn() }));

vi.mock('../../lib/learning/words', () => ({
  getWordsData,
  normalizeWordFilter: (value?: string) => ['all', 'recent', 'review', 'corrected'].includes(value ?? '') ? value : 'all',
}));

import { GET } from '../../app/api/words/route';

const responseData = {
  filter: 'all', languageCode: 'en', query: '', words: [], page: 1, totalPages: 1, totalFiltered: 0,
  dailyQueue: null,
  summary: {
    totalWords: 0, totalUses: 0, weeklyNew: 0, weeklyGoal: 10, toReview: 0,
    correctedWords: 0, newWords: 0, learningWords: 0, reviewWords: 0,
    difficultWords: 0, strongWords: 0, unusedWords: 0,
  },
};

describe('GET /api/words pagination contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWordsData.mockResolvedValue(responseData);
  });

  afterEach(() => vi.restoreAllMocks());

  it('forwards page=2 as the explicit third service argument', async () => {
    const response = await GET(new Request('http://localhost/api/words?filter=review&q=book&page=2'));

    expect(response.status).toBe(200);
    expect(getWordsData).toHaveBeenLastCalledWith('review', 'book', 2);
  });

  it('preserves the legacy service contract when page is absent', async () => {
    await GET(new Request('http://localhost/api/words?filter=all'));

    expect(getWordsData).toHaveBeenLastCalledWith('all', '', undefined);
  });

  it.each(['invalid', 'NaN', '0', '-7'])('normalizes invalid page %s to 1', async (page) => {
    await GET(new Request(`http://localhost/api/words?page=${page}`));

    expect(getWordsData).toHaveBeenLastCalledWith('all', '', 1);
  });

  it('floors finite fractional pages', async () => {
    await GET(new Request('http://localhost/api/words?page=2.9'));

    expect(getWordsData).toHaveBeenLastCalledWith('all', '', 2);
  });

  it('reports service timing and the exact response byte count without query text', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const response = await GET(new Request('http://localhost/api/words?q=private-search&page=1'));
    const raw = await response.text();

    expect(response.headers.get('server-timing')).toMatch(/words_service;dur=/);
    expect(Number(response.headers.get('content-length'))).toBe(new TextEncoder().encode(raw).byteLength);
    expect(log).toHaveBeenCalledOnce();
    const metrics = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(metrics).toMatchObject({ event: 'words_api_response', mode: 'paginated', page: 1, returnedWords: 0 });
    expect(JSON.stringify(metrics)).not.toContain('private-search');
    expect(metrics).not.toHaveProperty('query');
  });
});
