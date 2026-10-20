import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordUsageSummaryFields } from '@/lib/learning/conversations';
import type { TeableRecord } from '@/lib/supabase/client';
const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ listRecordsWhereAll: read }) }));
import { deriveSenseUsageDates } from '@/lib/learning/sense-usage-dates';
const occurrence = (message: string, senseId: string, correct = true, role = 'user') => { const id = `occ:${JSON.stringify([message, role, 'book', 1])}`; return [id, { id, senseId, correct }]; };
function summary(entries: Array<ReturnType<typeof occurrence>>, overrides = {}) { return { id: 'summary', fields: { user_id: 'user', word_id: 'word', conversation_id: 'conversation', last_used_at: '2099-01-01T00:00:00Z', credited_occurrences: Object.fromEntries(entries), ...overrides } } as unknown as TeableRecord<WordUsageSummaryFields>; }
const base = { wordId: 'word', userId: 'user', profileId: 'profile', senseIds: ['noun', 'verb'] };
beforeEach(() => {
  read.mockReset();
  read.mockImplementation(async (table: string) => table === 'conversations' ? [{ id: 'conversation', fields: { user_id: 'user', language_profile_id: 'profile' } }] : [
    { id: 'noun-message', fields: { user_id: 'user', conversation_id: 'conversation', role: 'user', created_at: '2026-10-16T10:00:00Z' } },
    { id: 'verb-message', fields: { user_id: 'user', conversation_id: 'conversation', role: 'user', created_at: '2026-10-16T11:00:00Z' } }
  ]);
});
describe('evidenced sense usage dates', () => {
  it('keeps noun and verb dates independent and never substitutes overall word dates', async () => {
    const result = await deriveSenseUsageDates({ ...base, summaries: [summary([occurrence('noun-message', 'noun'), occurrence('verb-message', 'verb')])] });
    expect(Object.fromEntries(result)).toEqual({ noun: '2026-10-16T10:00:00.000Z', verb: '2026-10-16T11:00:00.000Z' });
    expect(read).toHaveBeenCalledWith('messages', [{ field: 'user_id', value: 'user' }, { field: 'conversation_id', value: 'conversation' }]);
  });
  it('does not invent dates for legacy aggregate-only or incorrect, unknown and assistant occurrences', async () => {
    const result = await deriveSenseUsageDates({ ...base, summaries: [summary([]), summary([occurrence('noun-message', 'noun', false), occurrence('verb-message', 'foreign'), occurrence('noun-message', 'noun', true, 'assistant')])] });
    expect(result.size).toBe(0); expect(read).not.toHaveBeenCalled();
  });
  it('enforces word, user, conversation and language-profile ownership before joining messages', async () => {
    expect((await deriveSenseUsageDates({ ...base, summaries: [summary([occurrence('noun-message', 'noun')], { user_id: 'foreign' }), summary([occurrence('noun-message', 'noun')], { word_id: 'foreign' })] })).size).toBe(0);
    read.mockResolvedValue([{ id: 'conversation', fields: { user_id: 'user', language_profile_id: 'foreign' } }]);
    expect((await deriveSenseUsageDates({ ...base, summaries: [summary([occurrence('noun-message', 'noun')])] })).size).toBe(0);
    expect(read.mock.calls.every(call => call[0] === 'conversations')).toBe(true);
  });
  it('ignores missing, invalid-date, assistant and mismatched-conversation messages', async () => {
    read.mockImplementation(async (table: string) => table === 'conversations' ? [{ id: 'conversation', fields: { user_id: 'user', language_profile_id: 'profile' } }] : [
      { id: 'bad-date', fields: { user_id: 'user', conversation_id: 'conversation', role: 'user', created_at: 'invalid' } },
      { id: 'assistant', fields: { user_id: 'user', conversation_id: 'conversation', role: 'assistant', created_at: '2026-10-16T11:00:00Z' } },
      { id: 'foreign', fields: { user_id: 'user', conversation_id: 'foreign', role: 'user', created_at: '2026-10-16T11:00:00Z' } }
    ]);
    const entries = ['bad-date', 'assistant', 'foreign', 'missing'].map(id => occurrence(id, 'noun'));
    expect((await deriveSenseUsageDates({ ...base, summaries: [summary(entries)] })).size).toBe(0);
  });
});
