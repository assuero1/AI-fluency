import { beforeEach, describe, expect, it, vi } from 'vitest';
const { getConversation, recordUsage, ai, saveFeedback, recoverXp, getDb, policy } = vi.hoisted(() => ({ getConversation: vi.fn(), recordUsage: vi.fn(), ai: vi.fn(), saveFeedback: vi.fn(), recoverXp: vi.fn(), getDb: vi.fn(), policy: vi.fn() }));
vi.mock('@/lib/learning/conversations', () => ({ getConversation }));
vi.mock('@/lib/learning/vocabulary-selection', () => ({ recordKnownVocabularyUsage: recordUsage }));
vi.mock('@/lib/learning/conversation-vocabulary-policy', () => ({ conversationVocabularyPolicy: policy, HUNT_WORDS_ONLY: 'hunt-words-only-v1' }));
vi.mock('@/lib/supabase/server', () => ({ getRequestSupabaseClient: getDb }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: ai }));
vi.mock('@/lib/learning/feedback', () => ({ saveDailyFeedback: saveFeedback, recoverConversationXp: recoverXp }));
vi.mock('@/lib/learning/profile', () => ({ getSessionUser: async () => ({ fields: { timezone: 'America/Sao_Paulo' } }) }));
vi.mock('@/lib/learning/achievements', () => ({ evaluateAchievements: async () => [] }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ createEvent: async () => undefined, listRecordsWhere: async () => [], listRecordsWhereAll: async () => [] }) }));
import { completeFastConversation, processFastCompletion, queueFastAssessmentRetry, assessmentNeedsWork } from '@/lib/learning/fast-completion';
const real = { correction_score: 8, fluency_score: 7, strengths: 'Você contou sua rotina.', weaknesses: 'Atenção ao passado.', recommended_focus: 'Conte o que fez ontem.', recurring_errors: [], suggested_topics: [] };
type MockRow = Record<string, unknown>;
type QueryResult = { data: MockRow | null; error: null };
type MockCountQuery = {
  select: () => MockCountQuery;
  eq: () => MockCountQuery;
  then: <T>(resolve: (value: { count: number; error: null }) => T) => Promise<T>;
};
type MockUpdateQuery = {
  update: (v: Record<string, unknown>) => MockUpdateQuery;
  select: () => MockUpdateQuery;
  eq: (key: string, value: unknown) => MockUpdateQuery;
  maybeSingle: () => Promise<QueryResult>;
  single: () => Promise<QueryResult>;
  then: <T>(resolve: (value: QueryResult) => T) => Promise<T>;
};
let row: MockRow;
function db() {
  return { from: (table: string) => {
    if (table === 'words') { const q: MockCountQuery = { select: () => q, eq: () => q, then: (resolve) => Promise.resolve({count: 0, error: null}).then(resolve) }; return q; }
    let values: Record<string, unknown> | undefined;
    const filters: Array<[string, unknown]> = [];
    const execute = (): QueryResult => {
      const match = filters.every(([key, value]) => {
        if (!key.includes('->>')) return row[key] === value;
        const [col, prop] = key.split('->>');
        return (row[col] as Record<string, unknown> | undefined)?.[prop] === value;
      });
      if (match && values) Object.assign(row, structuredClone(values));
      return { data: match ? { ...row } : null, error: null };
    };
    const q: MockUpdateQuery = { update: (v) => { values = v; return q; }, select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q; }, maybeSingle: async () => execute(), single: async () => execute(), then: (resolve) => Promise.resolve(execute()).then(resolve) };
    return q;
  } };
}
beforeEach(() => {
  vi.clearAllMocks(); row = { id: 'conv', user_id: 'user', language_profile_id: 'profile', status: 'active', started_at: new Date(Date.now()-60000).toISOString(), ended_at: new Date().toISOString() };
  getConversation.mockImplementation(async () => ({ conversation: { id: row.id, fields: { ...row } }, topicTitle: 'Rotina', profile: { fields: { language_code: 'en' } }, messages: Array.from({length: 24}, (_, i) => ({ id: `m${i}`, fields: { role: i%2?'assistant':'user', text: `part-${i}`, channel: 'practice' } })).concat([{ id: 'teacher', fields: { role: 'user', text: 'teacher-only', channel: 'teacher' } }]), corrections: [] }));
  recordUsage.mockResolvedValue({ vocabularyPolicy: 'hunt-words-only-v1', localCountsConfirmed: true });
  policy.mockResolvedValue('hunt-words-only-v1'); getDb.mockImplementation(async () => db());
  ai.mockResolvedValue({ content: JSON.stringify(real), tokensUsed: 123 }); saveFeedback.mockResolvedValue({});
});
describe('fast mobile completion', () => {
  it('saves the practice without waiting for AI or inventing daily feedback', async () => {
    const result = await completeFastConversation('conv', { pausedMs: 0, completionPreview: { counts: [] } });
    expect(result.conversation.fields.status).toBe('completed'); expect((row.completion_review as { status: string }).status).toBe('pending');
    expect(recordUsage).toHaveBeenCalledWith('conv', expect.objectContaining({ completionPreview: { counts: [] } }), expect.any(Object));
    expect(ai).not.toHaveBeenCalled(); expect(saveFeedback).not.toHaveBeenCalled();
    await completeFastConversation('conv', {}); expect(recordUsage).toHaveBeenCalledTimes(1);
  });
  it('skips vocabulary RPC completely when the conversation has no hunt words', async () => {
    const result = await completeFastConversation('conv', { pausedMs: 0 });
    expect(result.conversation.fields.status).toBe('completed');
    expect(recordUsage).not.toHaveBeenCalled();
  });
  it('does not complete after a credit failure when hunt words are active', async () => {
    row.hunt_words = JSON.stringify([{ wordId: 'w1', lemma: 'plan', translation: 'plano', forms: [] }]);
    recordUsage.mockRejectedValue(Error('offline')); await expect(completeFastConversation('conv', {})).rejects.toThrow('offline'); expect(row.status).toBe('active');
  });
  it('requires authorization and keeps historical completions unchanged', async () => {
    row.status = 'completed'; await expect(completeFastConversation('conv', {})).rejects.toMatchObject({ status: 409 }); expect(row.completion_review).toBeUndefined();
    getConversation.mockResolvedValue(null); await expect(completeFastConversation('conv', {})).rejects.toMatchObject({ status: 404 });
  });
});
describe('short assessment lifecycle', () => {
  beforeEach(() => { row.status = 'completed'; row.completion_review = { version: 1, status: 'pending', attempt: 0 }; });
  it('reads the whole practice, excludes teacher chat, saves only real assessment and never regenerates ready results', async () => {
    await processFastCompletion('conv');
    const review = row.completion_review as { status: string; result?: unknown };
    expect(review.status).toBe('ready'); expect(review.result).toEqual(real);
    const prompt = ai.mock.calls[0][0][1].content;
    expect(prompt).toContain('part-0'); expect(prompt).toContain('part-23'); expect(prompt).not.toContain('teacher-only');
    expect(saveFeedback).toHaveBeenCalledWith(expect.any(Object), [], [], real, expect.any(String), expect.objectContaining({ timeZone: 'America/Sao_Paulo' }));
    await processFastCompletion('conv'); expect(ai).toHaveBeenCalledTimes(1);
  });
  it.each(['timeout', 'invalid JSON', 'persistence'])('leaves an explicit unavailable assessment after %s, with no fabricated result', async failure => {
    if (failure === 'timeout') ai.mockRejectedValue(Error('timeout'));
    if (failure === 'invalid JSON') ai.mockResolvedValue({ content: '{}', tokensUsed: 2 });
    if (failure === 'persistence') saveFeedback.mockRejectedValue(Error('DB failed'));
    await processFastCompletion('conv');
    const review = row.completion_review as { status: string; result?: unknown };
    expect(review.status).toBe('unavailable'); expect(review.result).toBeUndefined(); expect(row.status).toBe('completed');
    if(failure !== 'persistence') expect(saveFeedback).not.toHaveBeenCalled();
  });
  it('leases one worker across concurrent calls', async () => {
    await Promise.all([processFastCompletion('conv'), processFastCompletion('conv')]); expect(ai).toHaveBeenCalledTimes(1);
  });
  it('recovers expired leases and bounds retries', async () => {
    row.completion_review = { version: 1, status: 'processing', attempt: 1, leaseId: 'old', startedAt: new Date(Date.now()-120000).toISOString() };
    expect(assessmentNeedsWork(row.completion_review as Parameters<typeof assessmentNeedsWork>[0])).toBe(true); await processFastCompletion('conv'); expect((row.completion_review as { status: string }).status).toBe('ready');
    row.completion_review = { version: 1, status: 'unavailable', attempt: 3 };
    await expect(queueFastAssessmentRetry('conv')).rejects.toMatchObject({ status: 409 });
  });
  it('queues an explicit retry durably before acknowledging it', async () => {
    row.completion_review = { version: 1, status: 'unavailable', attempt: 1 };
    await queueFastAssessmentRetry('conv');
    const review = row.completion_review as { status: string; attempt: number };
    expect(review.status).toBe('pending'); expect(review.attempt).toBe(1);
  });
});
