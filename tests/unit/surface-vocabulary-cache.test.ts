import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ session: { id: 'signed-session', fields: { user_id: 'cache-user', language_profile_id: 'cache-profile', conversation_id: 'cache-conversation', configuration_json: '{"vocabularyModel":"surface-v1","interactionMode":"simulation","targetUserMessageCount":8}' } }, key: 'synthetic-server-signing-key', readFail: false, writeFail: false, ai: vi.fn(), write: vi.fn() }));
vi.mock('@/lib/env', () => ({ getEnv: () => state.key }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({
  listRecordsWhereAll: async (_table: string, filters: Array<{ field: string; value: string }>) => { if (state.readFail) throw new Error('cache read unavailable'); return filters.every(filter => state.session.fields[filter.field as keyof typeof state.session.fields] === filter.value) ? [state.session] : []; },
  getRecord: async () => state.session,
  updateRecord: async (_table: string, _id: string, fields: { configuration_json: string }) => { if (state.writeFail) throw new Error('cache write unavailable'); state.write(); const reorder = (item: unknown): unknown => Array.isArray(item) ? item.map(reorder) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).reverse().map(([key, value]) => [key, reorder(value)])) : item;
    state.session.fields.configuration_json = JSON.stringify(reorder(JSON.parse(fields.configuration_json))); return state.session; }
}) }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: state.ai }));
vi.mock('@/lib/learning/meaning-verification', () => ({ verifyVocabularyMeanings: async (items: Array<{ id: string; translation: string }>) => new Map(items.map(item => [item.id, { verdict: item.translation === 'auxiliary' ? 'uncertain' : 'valid' }])) }));
import { readSignedSurfaceCache, signSurfaceCache, loadSurfaceVocabularyCache } from '@/lib/learning/surface-vocabulary-cache';
const scope = { conversationId: 'cache-conversation', userId: 'cache-user', profileId: 'cache-profile' };
const hash = 'a'.repeat(64);
beforeEach(() => { state.key = 'synthetic-server-signing-key'; state.readFail = false; state.writeFail = false; state.write.mockClear(); state.ai.mockReset(); state.session.fields.configuration_json = '{"vocabularyModel":"surface-v1","interactionMode":"simulation","targetUserMessageCount":8}'; });
describe('signed surface contextual cache', () => {
  it('rejects forged signatures, changed content hashes, expired entries and other ownership scopes', () => {
    const now = Date.now();
    const entries = { [hash]: { expires: now + 10000, value: { lemma: 'word', translation: 'palavra', partOfSpeech: 'noun', isNewSense: true } } };
    const signed = signSurfaceCache(entries, scope, state.key);
    expect(readSignedSurfaceCache(signed, scope, state.key, now)).toEqual(entries);
    expect(readSignedSurfaceCache({ ...signed, signature: 'b'.repeat(64) }, scope, state.key, now)).toEqual({});
    expect(readSignedSurfaceCache({ ...signed, payload: { ...signed.payload, entries: { ['c'.repeat(64)]: entries[hash] } } }, scope, state.key, now)).toEqual({});
    expect(readSignedSurfaceCache(signed, scope, state.key, now + 10001)).toEqual({});
    for (const other of [{ ...scope, userId: 'foreign' }, { ...scope, profileId: 'foreign' }, { ...scope, conversationId: 'foreign' }]) expect(readSignedSurfaceCache(signed, other, state.key, now)).toEqual({});
    expect(readSignedSurfaceCache(signed, scope, '', now)).toEqual({});
  });
  it('does not load or modify legacy sessions, missing key, or other scoped sessions', async () => {
    state.session.fields.configuration_json = '{"interactionMode":"conversation"}';
    expect(await loadSurfaceVocabularyCache(scope)).toBeNull();
    expect(await loadSurfaceVocabularyCache({ ...scope, userId: 'foreign' })).toBeNull();
    state.key = '';
    expect(await loadSurfaceVocabularyCache(scope)).toBeNull();
    expect(state.write).not.toHaveBeenCalled();
  });
  it('reuses signed verified and pending results across module resets; explicit retry only repeats pending analysis', async () => {
    state.ai.mockImplementation(async (messages: Array<{ content: string }>) => ({ content: JSON.stringify(JSON.parse(messages[1].content).items.map((item: { id: string; spelling: string }) => ({ id: item.id, translation: item.spelling, part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }))) }));
    const candidates = ['peculiar', 'auxiliary'].map(text => ({ id: `signed-${text}`, text, normalized: text, source: 'user' as const, messageId: 'signed-message', context: `signed test <target>${text}</target>`, occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true }));
    let surface = await import('@/lib/learning/surface-vocabulary');
    const first = await surface.analyzeSurfaceVocabulary(candidates, 'en', [], 'pt-BR', { scope });
    expect(first['signed-auxiliary'].uncertain).toBe(true);
    expect(state.ai).toHaveBeenCalledTimes(1);
    const config = JSON.parse(state.session.fields.configuration_json);
    expect(config).toMatchObject({ interactionMode: 'simulation', targetUserMessageCount: 8 });
    const persisted = Object.values(config.surfaceVocabularyAnalysisV1.payload.entries) as Array<{ expires: number; value: { uncertain?: boolean } }>;
    expect(persisted.find(entry => entry.value.uncertain)!.expires).toBeLessThan(Date.now() + 121000);
    vi.resetModules(); state.ai.mockClear(); state.write.mockClear();
    surface = await import('@/lib/learning/surface-vocabulary');
    expect(await surface.analyzeSurfaceVocabulary(candidates, 'en', [], 'pt-BR', { scope })).toEqual(first);
    expect(state.ai).not.toHaveBeenCalled(); expect(state.write).not.toHaveBeenCalled();
    await surface.analyzeSurfaceVocabulary(candidates, 'en', [], 'pt-BR', { scope, retryUnresolved: true });
    expect(state.ai).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.ai.mock.calls[0][0][1].content).items.map((item: { spelling: string }) => item.spelling)).toEqual(['auxiliary']);
  });
  it('treats scoped cache read and write failures as best effort', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.readFail = true;
    expect(await loadSurfaceVocabularyCache(scope)).toBeNull();
    state.readFail = false;
    const cache = await loadSurfaceVocabularyCache(scope);
    state.writeFail = true;
    await expect(cache!.write({ [hash]: { expires: Date.now() + 10000, value: { lemma: 'word', translation: 'palavra', partOfSpeech: 'noun', isNewSense: true } } })).resolves.toBeUndefined();
    warning.mockRestore();
  });
  it('ignores inventory order changes and prefers a valid durable entry over expired memory', async () => {
    state.ai.mockImplementation(async (messages: Array<{ content: string }>) => ({ content: JSON.stringify(JSON.parse(messages[1].content).items.map((item: { id: string }) => ({ id: item.id, translation: 'livro', part_of_speech: 'noun', sense_status: 'known_sense', matchedSenseId: 'sense-a' }))) }));
    const candidate = { id: 'ordering-book', text: 'book', normalized: 'book', source: 'user' as const, messageId: 'ordering-message', context: 'signed inventory ordering <target>book</target>', occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true };
    const records = [{ id: 'sense-a', translation: 'livro', translationLocale: 'pt-BR' }, { id: 'sense-b', translation: 'reservar', translationLocale: 'pt-BR' }];
    const surface = await import('@/lib/learning/surface-vocabulary');
    await surface.analyzeSurfaceVocabulary([candidate], 'en', [{ lemma: 'book', senses: ['livro', 'reservar'], senseRecords: records }], 'pt-BR', { scope });
    state.ai.mockClear();
    const nextNow = Date.now() + 600001;
    const config = JSON.parse(state.session.fields.configuration_json);
    const entries = config.surfaceVocabularyAnalysisV1.payload.entries;
    for (const entry of Object.values(entries) as Array<{ expires: number }>) entry.expires = nextNow + 10000;
    config.surfaceVocabularyAnalysisV1 = signSurfaceCache(entries, scope, state.key);
    state.session.fields.configuration_json = JSON.stringify(config);
    const time = vi.spyOn(Date, 'now').mockReturnValue(nextNow);
    try {
      const result = await surface.analyzeSurfaceVocabulary([candidate], 'en', [{ lemma: 'book', senses: ['RESERVAR', 'LIVRO'], senseRecords: [...records].reverse() }], 'pt-BR', { scope });
      expect(result[candidate.id].matchedSenseId).toBe('sense-a');
      expect(state.ai).not.toHaveBeenCalled();
    } finally { time.mockRestore(); }
  });

  it('reuses signed semantic reconciliation across workers for a polysemous spelling', async () => {
    state.ai.mockImplementation(async (messages: Array<{ content: string }>) => {
      const input = JSON.parse(messages[1].content);
      if (messages[0].content.startsWith('Reconcile')) return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, representativeId: item.id, status: 'certain' }))) };
      return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, translation: item.id === 'poly-finance' ? 'banco' : 'margem', part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }))) };
    });
    const candidates = ['finance', 'river'].map(sense => ({ id: `poly-${sense}`, text: 'bank', normalized: 'bank', source: 'user' as const, messageId: `poly-${sense}`, context: `signed polysemy ${sense} <target>bank</target>`, occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true }));
    let surface = await import('@/lib/learning/surface-vocabulary');
    const first = await surface.analyzeSurfaceVocabulary(candidates, 'en', [], 'pt-BR', { scope });
    expect(state.ai).toHaveBeenCalledTimes(2);
    vi.resetModules(); state.ai.mockClear();
    surface = await import('@/lib/learning/surface-vocabulary');
    expect(await surface.analyzeSurfaceVocabulary(candidates, 'en', [], 'pt-BR', { scope })).toEqual(first);
    expect(state.ai).not.toHaveBeenCalled();
  });

  it('accepts signed entries after JSONB recursively changes object key order', () => {
    const entries = { [hash]: { expires: Date.now() + 10000, value: { lemma: 'word', translation: 'palavra', partOfSpeech: 'noun', isNewSense: true } } };
    const signed = signSurfaceCache(entries, scope, state.key);
    const reorder = (item: unknown): unknown => Array.isArray(item) ? item.map(reorder) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).reverse().map(([key, value]) => [key, reorder(value)])) : item;
    expect(readSignedSurfaceCache(reorder(signed), scope, state.key)).toEqual(entries);
  });

});
