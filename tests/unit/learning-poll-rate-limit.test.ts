import { describe, expect, it } from 'vitest';
import { matchApiRateLimitRule } from '../../lib/api/rate-limit';

describe('learning session polling', () => {
  it('gives status reads a separate budget from expensive creation', () => {
    expect(matchApiRateLimitRule('/api/practice/new-words', 'GET')).toMatchObject({ name: 'new-words-status', limitPerMinute: 60 });
    expect(matchApiRateLimitRule('/api/practice/flashcards', 'GET')).toMatchObject({ name: 'flashcards-status', limitPerMinute: 60 });
    expect(matchApiRateLimitRule('/api/practice/new-words', 'POST')?.name).toBe('new-words-create');
    expect(matchApiRateLimitRule('/api/practice/flashcards', 'POST')?.name).toBe('flashcards-create');
  });
});
