import { beforeEach, describe, expect, it, vi } from 'vitest';
import { durableVocabularyUsageDouble } from '../helpers/durable-vocabulary-usage';

type Row = { id: string; fields: Record<string, unknown> };
const mock = vi.hoisted(() => ({
  ai: vi.fn(), getConversation: vi.fn(), list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), batch: vi.fn(),
  words: [] as Row[], sessions: [] as Row[], summaries: [] as Row[], senses: [] as Row[],
}));
vi.mock('../../lib/ai/client', () => ({ createChatCompletion: mock.ai }));
vi.mock('../../lib/learning/conversations', async (original) => ({ ...await original<typeof import('../../lib/learning/conversations')>(), getConversation: mock.getConversation }));
vi.mock('../../lib/learning/feedback', () => ({ addSavedWordsToDailyFeedback: vi.fn() }));
vi.mock('../../lib/supabase/client', () => ({
  TeableRequestError: class extends Error {},
  getTeableClient: () => ({ listRecordsWhereAll: mock.list, listRecordsWhere: async (table: string, field: string, value: string) => mock.list(table, [{ field, value }]),
    getRecord: mock.get, createRecord: mock.create, updateRecord: mock.update, recordKnownVocabularyUsageBatch: mock.batch,
    recordVocabularyUsageDurably: (...args: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>) => durableVocabularyUsageDouble({ words: mock.words, senses: mock.senses, summaries: mock.summaries }, mock.create, mock.update)(...args) }),
}));

const policy = 'hunt-words-only-v1';
const word = (id: string, spelling: string, scope: Record<string, unknown> = {}): Row => ({ id, fields: {
  user_id: 'owner', language_profile_id: 'profile', lemma: spelling, display_text: spelling,
  translation: 'tradução', total_uses: 0, forms_json: '["working","worked"]', ...scope,
} });
const message = (id: string, role: string, text: string): Row => ({ id, fields: { role, text, created_at: '2026-10-20T10:00:00.000Z' } });
const context = () => ({
  conversation: { id: 'hunt-chat', fields: { user_id: 'owner', language_profile_id: 'profile', status: 'completed',
    hunt_words: JSON.stringify([{ wordId: 'target-work', lemma: 'work', translation: 'trabalhar', forms: ['working'] }, { wordId: 'target-cafe', lemma: 'café', translation: 'café', forms: [] }]) } },
  profile: { id: 'profile', fields: { language_code: 'en' } },
  messages: [message('user-1', 'user', 'Work work WORK working worked café cafe bonus'), message('teacher-1', 'assistant', 'work café bonus')], corrections: [],
});

describe('creation-time hunt-only vocabulary policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.words.splice(0, mock.words.length, word('target-work', 'work'), word('target-cafe', 'café'), word('non-target', 'bonus'));
    mock.summaries.splice(0); mock.senses.splice(0);
    mock.sessions.splice(0, mock.sessions.length, { id: 'session', fields: { user_id: 'owner', language_profile_id: 'profile', conversation_id: 'hunt-chat', configuration_json: JSON.stringify({ vocabularyPolicy: policy, vocabularyModel: 'surface-v1' }) } });
    mock.getConversation.mockResolvedValue(context());
    const table = (name: string) => name === 'words' ? mock.words : name === 'practiceSessions' ? mock.sessions : name === 'wordSenses' ? mock.senses : mock.summaries;
    mock.list.mockImplementation(async (name: string, filters: Array<{ field: string; value: unknown }>) => table(name).filter(row => filters.every(f => row.fields[f.field] === f.value)));
    mock.get.mockRejectedValue(new Error('not found'));
    mock.ai.mockRejectedValue(new Error('hunt-only must not invoke lexical AI'));
    mock.create.mockImplementation(async (name: string, fields: Record<string, unknown>) => { const row = { id: `${name}-${table(name).length}`, fields: { ...fields } }; table(name).push(row); return row; });
    mock.update.mockImplementation(async (name: string, id: string, fields: Record<string, unknown>) => { const row = table(name).find(row => row.id === id)!; Object.assign(row.fields, fields); return row; });
    mock.batch.mockImplementation(async (_conversation: string, entries: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>[0][]) => Promise.all(entries.map(entry => durableVocabularyUsageDouble({ words: mock.words, senses: mock.senses, summaries: mock.summaries }, mock.create, mock.update)(entry))));
  });

  it('exposes authoritative policy and no discoverable vocabulary, without lexical AI', async () => {
    const api = await import('../../lib/learning/vocabulary-selection');
    expect(await api.getConversationVocabularyInput('hunt-chat', true)).toMatchObject({ vocabularyPolicy: policy, messages: [], corrections: [], words: [] });
    expect(await api.getConversationVocabularyGroups('hunt-chat', ['user:bonus'], { includeNewSenses: true })).toEqual([]);
    expect(mock.ai).not.toHaveBeenCalled();
    expect(mock.create.mock.calls.filter(([table]) => table === 'words' || table === 'wordSenses')).toEqual([]);
  });

  it('credits repeated exact target spelling, preserving accents and excluding teacher, families and other known words', async () => {
    const { recordKnownVocabularyUsage } = await import('../../lib/learning/vocabulary-selection');
    await recordKnownVocabularyUsage('hunt-chat');
    expect(mock.summaries.map(row => [row.fields.word_id, row.fields.observed_count, row.fields.correct_use_count]).sort()).toEqual([
      ['target-cafe', 1, 1], ['target-work', 3, 3],
    ]);
    expect(mock.words.map(row => row.fields.total_uses)).toEqual([3, 1, 0]);
    expect(mock.ai).not.toHaveBeenCalled();
  });

  it('keeps observation and correction counts separate from correct-use credit', async () => {
    const current = context();
    current.messages = [message('user-1', 'user', 'work work')];
    current.corrections = [{ id: 'correction', fields: { message_id: 'user-1', original_text: 'work work', corrected_text: 'work works' } }] as never;
    mock.getConversation.mockResolvedValue(current);
    await (await import('../../lib/learning/vocabulary-selection')).recordKnownVocabularyUsage('hunt-chat');
    expect(mock.summaries[0].fields).toMatchObject({ observed_count: 2, correct_use_count: 1, correction_count: 1 });
    expect(mock.words[0].fields.total_uses).toBe(1);
  });

  it('retries after module restart and concurrent calls without duplicate credit', async () => {
    let api = await import('../../lib/learning/vocabulary-selection');
    await api.recordKnownVocabularyUsage('hunt-chat');
    vi.resetModules();
    api = await import('../../lib/learning/vocabulary-selection');
    await Promise.all([api.recordKnownVocabularyUsage('hunt-chat'), api.recordKnownVocabularyUsage('hunt-chat')]);
    expect(mock.words.map(row => row.fields.total_uses)).toEqual([3, 1, 0]);
    expect(mock.summaries).toHaveLength(2);
  });

  it('excludes learner messages sent through the teacher channel', async () => {
    const current = context();
    current.messages = [{ ...message('teacher-user', 'user', 'work café'), fields: { ...message('teacher-user', 'user', 'work café').fields, channel: 'teacher' } }];
    mock.getConversation.mockResolvedValue(current);
    await (await import('../../lib/learning/vocabulary-selection')).recordKnownVocabularyUsage('hunt-chat');
    expect(mock.summaries).toEqual([]);
    expect(mock.ai).not.toHaveBeenCalled();
  });

  it('does not present a word as reinforced when every observed use was corrected', async () => {
    const current = context();
    current.messages = [message('wrong', 'user', 'work')];
    current.corrections = [{ id: 'correction', fields: { message_id: 'wrong', original_text: 'work', corrected_text: 'worked' } }];
    mock.getConversation.mockResolvedValue(current);
    const result = await (await import('../../lib/learning/vocabulary-selection')).recordKnownVocabularyUsage('hunt-chat');
    expect(result.savedWords).toEqual([]);
    expect(mock.summaries).toEqual([]);
    expect(mock.words.every(row => row.fields.total_uses === 0)).toBe(true);
    expect(mock.ai).not.toHaveBeenCalled();
  });

  it('gives no credit when no hunt words were assigned', async () => {
    const current = context(); current.conversation.fields.hunt_words = '[]'; mock.getConversation.mockResolvedValue(current);
    await (await import('../../lib/learning/vocabulary-selection')).recordKnownVocabularyUsage('hunt-chat');
    expect(mock.summaries).toEqual([]);
    expect(mock.batch).not.toHaveBeenCalled();
    expect(mock.ai).not.toHaveBeenCalled();
  });

  it('does not accept word IDs owned by another user or profile, even with matching spelling', async () => {
    mock.words[0].fields.user_id = 'other-user'; mock.words[1].fields.language_profile_id = 'other-profile';
    // A same-spelling inventory entry must not replace the assigned ID.
    mock.words.push(word('replacement', 'work'));
    await (await import('../../lib/learning/vocabulary-selection')).recordKnownVocabularyUsage('hunt-chat');
    expect(mock.summaries).toEqual([]);
    expect(mock.words.every(row => row.fields.total_uses === 0)).toBe(true);
  });

  it('blocks candidate additions without lexical analysis', async () => {
    const api = await import('../../lib/learning/vocabulary-selection');
    await expect(api.saveSelectedVocabulary('hunt-chat', ['user:bonus'])).rejects.toMatchObject({ status: 409 });
    expect(mock.words).toHaveLength(3); expect(mock.senses).toHaveLength(0);
    expect(mock.ai).not.toHaveBeenCalled();
  });

  it.each(['legacy', 'word-count-new-only-v1'])('preserves the %s marker', async marker => {
    mock.sessions[0].fields.configuration_json = JSON.stringify({ vocabularyPolicy: marker });
    const input = await (await import('../../lib/learning/vocabulary-selection')).getConversationVocabularyInput('hunt-chat');
    expect(input.vocabularyPolicy).toBe(marker);
  });

  it.each(['user_id', 'language_profile_id', 'conversation_id'])('does not adopt a foreign session marker scoped by %s', async field => {
    mock.sessions[0].fields[field] = 'foreign';
    expect((await (await import('../../lib/learning/vocabulary-selection')).getConversationVocabularyInput('hunt-chat')).vocabularyPolicy).toBe('legacy');
  });
});
