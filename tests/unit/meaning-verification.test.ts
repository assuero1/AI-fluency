import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ ai: vi.fn(), read: vi.fn(async () => []), write: vi.fn(async () => undefined) }));
vi.mock("@/lib/learning/meaning-verification-store", () => ({ readMeaningVerdicts: mocks.read, writeMeaningVerdicts: mocks.write }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: mocks.ai }));
const pair = { id: 'entry', lemma: 'creer', translation: 'achar', partOfSpeech: 'verbo', context: '¿Crees que es buena idea?' };
const response = (items: unknown[]) => ({ content: JSON.stringify({ items }) });
const valid = (id: string, lemma = pair.lemma, translation = pair.translation) => ({ id, lemma, translation, verdict: 'valid', spellingVerdict: 'valid', reason: 'Dictionary form and contextual meaning match' });

describe('independent verification of vocabulary meanings', () => {
  beforeEach(() => { vi.resetModules(); mocks.ai.mockReset(); mocks.read.mockReset().mockResolvedValue([]); mocks.write.mockReset().mockResolvedValue(undefined); });

  it('accepts legitimate polysemy without reducing a word to one translation', async () => {
    const items = [
      { id: 'belief', lemma: 'creer', translation: 'acreditar', context: 'Creo en ti' },
      { ...pair, id: 'opinion' },
      { id: 'money', lemma: 'bank', translation: 'banco', context: 'I deposited money at the bank' },
      { id: 'river', lemma: 'bank', translation: 'margem', context: 'We sat on the river bank' }
    ];
    mocks.ai.mockResolvedValue(response(items.map(item => valid(item.id, item.lemma, item.translation))));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    const results = await verifyVocabularyMeanings(items, 'es', 'pt-BR');
    expect([...results.values()].every(item => item.verdict === 'valid')).toBe(true);
    const payload = JSON.parse(mocks.ai.mock.calls[0][0][1].content);
    expect(payload.items[1]).toMatchObject({ lemma: 'creer', translation: 'achar', context: pair.context });
    expect(mocks.ai.mock.calls[0][0][0].content).toContain('Polysemy is allowed');
  });

  it.each([
    ['creer', 'achas', 'Conjugation instead of the infinitive'],
    ['deber', 'devo', 'Conjugation instead of the infinitive'],
    ['bank', 'banana', 'Not a meaning of this word'],
    ['bank', 'margem', 'Incompatible with the financial context']
  ])('blocks %s/%s even when the candidate has a plausible shape', async (lemma, translation, reason) => {
    mocks.ai.mockResolvedValue(response([{ id: 'entry', lemma, translation, verdict: 'invalid', reason, correctedTranslation: 'suggestion' }]));
    const { assertVerifiedMeanings } = await import('@/lib/learning/meaning-verification');
    await expect(assertVerifiedMeanings([{ ...pair, lemma, translation }], 'es', 'pt-BR')).rejects.toMatchObject({ status: 422 });
    expect(mocks.ai).toHaveBeenCalledTimes(2); // A suggestion never approves itself.
  });

  it.each([
    [],
    [valid('foreign-id')],
    [valid('entry'), valid('entry')],
    [{ id: 'entry', verdict: 'uncertain' }],
    [{ id: 'entry', verdict: true }]
  ].map(rows => [rows]))('requires an explicit, unique verdict for each supplied ID: %j', async rows => {
    mocks.ai.mockResolvedValue(response(rows));
    const { assertVerifiedMeanings } = await import('@/lib/learning/meaning-verification');
    await expect(assertVerifiedMeanings([pair], 'es')).rejects.toMatchObject({ status: 422 });
  });

  it.each(['provider outage', 'malformed JSON'])('fails closed on %s', async failure => {
    if (failure === 'provider outage') mocks.ai.mockRejectedValue(new Error('offline'));
    else mocks.ai.mockResolvedValue({ content: 'not JSON' });
    const { assertVerifiedMeanings } = await import('@/lib/learning/meaning-verification');
    await expect(assertVerifiedMeanings([pair], 'es')).rejects.toMatchObject({ status: 503 });
  });

  it('rejects an approval attached to a different word or translation', async () => {
    mocks.ai.mockResolvedValue(response([valid('entry', 'deber', 'dever')]));
    const { assertVerifiedMeanings } = await import('@/lib/learning/meaning-verification');
    await expect(assertVerifiedMeanings([pair], 'es')).rejects.toMatchObject({ status: 422 });
  });

  it('caches only approvals for the exact content, languages and context', async () => {
    mocks.ai.mockResolvedValue(response([valid('entry')]));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    await verifyVocabularyMeanings([pair], 'es', 'pt-BR');
    await verifyVocabularyMeanings([pair], 'es', 'pt-BR');
    expect(mocks.ai).toHaveBeenCalledTimes(1);
    await verifyVocabularyMeanings([{ ...pair, translation: 'achas' }], 'es', 'pt-BR');
    await verifyVocabularyMeanings([{ ...pair, context: 'Creo en ti' }], 'es', 'pt-BR');
    await verifyVocabularyMeanings([pair], 'en', 'pt-BR');
    await verifyVocabularyMeanings([pair], 'es', 'en');
    expect(mocks.ai).toHaveBeenCalledTimes(6);
  });

  it('reuses contextual approvals for dictionary saves without querying storage again', async () => {
    mocks.ai.mockResolvedValue(response([valid('entry')]));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    await verifyVocabularyMeanings([pair], 'es');
    mocks.read.mockClear();
    await verifyVocabularyMeanings([{ ...pair, context: undefined }], 'es');
    expect(mocks.ai).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledWith([]);
    await verifyVocabularyMeanings([{ ...pair, translation: 'banana', context: undefined }], 'es');
    expect(mocks.read.mock.calls[1][0]).toHaveLength(1);
    expect(mocks.ai.mock.calls.length).toBeGreaterThan(1);
  });

  it('rechecks rejected content instead of persisting a negative or provisional result', async () => {
    mocks.ai.mockResolvedValueOnce(response([{ id: 'entry', lemma: pair.lemma, translation: pair.translation, verdict: 'invalid' }])).mockResolvedValueOnce(response([{ id: 'entry', lemma: pair.lemma, translation: pair.translation, verdict: 'invalid' }])).mockResolvedValueOnce(response([valid('entry')]));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    expect((await verifyVocabularyMeanings([pair], 'es')).get('entry')?.verdict).toBe('invalid');
    expect((await verifyVocabularyMeanings([pair], 'es')).get('entry')?.verdict).toBe('valid');
    expect(mocks.ai).toHaveBeenCalledTimes(3);
  });

  it('reuses the approval from generation when review uses the language code and omits POS', async () => {
    mocks.ai.mockResolvedValue(response([valid('entry')]));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    await verifyVocabularyMeanings([pair], 'Espanhol', 'pt-BR');
    const reviewPair = { ...pair, partOfSpeech: undefined };
    await verifyVocabularyMeanings([reviewPair], 'es', 'pt-BR');
    expect(mocks.ai).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.ai.mock.calls[0][0][1].content).targetLanguage).toBe('es');
  });
});

 it('reuses a persisted approval across a new server instance', async () => {
  vi.resetModules(); mocks.ai.mockReset();
  mocks.read.mockResolvedValue([{ content_key: '', verdict: 'valid', reason: 'approved', next_review_at: null }] as never);
  const { meaningContentKey, verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  mocks.read.mockResolvedValue([{ content_key: meaningContentKey(pair, 'es', 'pt-BR'), verdict: 'valid', reason: 'approved', next_review_at: null }] as never);
  expect((await verifyVocabularyMeanings([pair], 'es')).get(pair.id)?.verdict).toBe('valid');
  expect(mocks.ai).not.toHaveBeenCalled();
 });
 it('allows a second independent review to resolve a false rejection', async () => {
  vi.resetModules(); mocks.read.mockResolvedValue([]);
  mocks.ai.mockReset().mockResolvedValueOnce(response([{ ...pair, verdict: 'invalid' }])).mockResolvedValueOnce(response([valid('entry')]));
  const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  expect((await verifyVocabularyMeanings([pair], 'es')).get('entry')?.verdict).toBe('valid');
 });

it('keeps approved words if the second reviewer for one suspicious entry is unavailable', async () => {
 vi.resetModules(); mocks.read.mockResolvedValue([]); mocks.ai.mockReset();
 const items = [{id:'good',lemma:'cat',translation:'gato'}, {id:'bad',lemma:'bank',translation:'banana'}];
 mocks.ai.mockResolvedValueOnce(response([{...items[0],verdict:'valid',spellingVerdict:'valid'}, {...items[1],verdict:'invalid'}])).mockRejectedValueOnce(new Error('offline'));
 const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
 const result = await verifyVocabularyMeanings(items,'en','pt-BR',{tolerateUnavailable:true});
 expect(result.get('good')?.verdict).toBe('valid');
 expect(result.get('bad')?.verdict).toBe('uncertain');
});

describe('bounded independent verifier batches', () => {
  beforeEach(() => {
    vi.resetModules(); mocks.ai.mockReset(); mocks.read.mockReset().mockResolvedValue([]);
    mocks.write.mockReset().mockResolvedValue(undefined);
  });
  const candidates = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `item-${i}`, lemma: `word-${i}`, translation: `meaning-${i}` }));

  it('runs 36 entries in two controlled waves, at most two calls in flight', async () => {
    const releases: (() => void)[] = [];
    let active = 0; let peak = 0;
    mocks.ai.mockImplementation((messages) => {
      const { items } = JSON.parse(messages[1].content);
      active++; peak = Math.max(peak, active);
      return new Promise(resolve => releases.push(() => {
        active--; resolve(response(items.map((item: typeof pair) => valid(item.id, item.lemma, item.translation))));
      }));
    });
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    const promise = verifyVocabularyMeanings(candidates(36), 'en');
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    expect(active).toBe(2);
    releases[0]();
    await vi.waitFor(() => expect(releases).toHaveLength(3));
    expect(active).toBe(2);
    releases[1](); releases[2]();
    const results = await promise;
    expect(results.size).toBe(36); expect(peak).toBe(2);
    expect([...results.values()].every(item => item.verdict === 'valid')).toBe(true);
    expect(mocks.ai.mock.calls.every(call => JSON.parse(call[0][1].content).items.length === 12)).toBe(true);
  });

  it('keeps independent rechecks within the same concurrency bound', async () => {
    const items = candidates(25);
    let active = 0; let peak = 0;
    mocks.ai.mockImplementation(async (messages, options) => {
      active++; peak = Math.max(peak, active);
      const batch = JSON.parse(messages[1].content).items;
      await Promise.resolve(); active--;
      return response(batch.map((item: typeof pair) => ({ ...item, spellingVerdict: 'valid', verdict: options.operation.endsWith('recheck') ? 'valid' : 'invalid' })));
    });
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    const results = await verifyVocabularyMeanings(items, 'en');
    expect(peak).toBe(2); expect(mocks.ai).toHaveBeenCalledTimes(6);
    expect([...results.values()].every(item => item.verdict === 'valid')).toBe(true);
    for (const call of mocks.ai.mock.calls.filter(call => call[1].operation.endsWith('recheck'))) {
      expect(call[0][0].content).toContain('independent second review');
      expect(call[0][1].content).not.toContain('verdict');
    }
  });

  it('fails closed and stops scheduling batches after provider failure', async () => {
    mocks.ai.mockRejectedValue(new Error('offline'));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    await expect(verifyVocabularyMeanings(candidates(48), 'en')).rejects.toMatchObject({ status: 503 });
    expect(mocks.ai).toHaveBeenCalledTimes(2);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('returns uncertainty for failed batches when availability is tolerated', async () => {
    mocks.ai.mockRejectedValue(new Error('offline'));
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    const results = await verifyVocabularyMeanings(candidates(25), 'en', 'pt-BR', { tolerateUnavailable: true });
    expect(results.size).toBe(25); expect(mocks.ai).toHaveBeenCalledTimes(3);
    expect([...results.values()].every(item => item.verdict === 'uncertain')).toBe(true);
    expect(mocks.write).toHaveBeenCalledWith([]);
  });
});

it('attributes verification, recheck and cache work without logging candidate content', async () => {
  vi.resetModules(); mocks.ai.mockReset(); mocks.read.mockReset().mockResolvedValue([]); mocks.write.mockReset().mockResolvedValue(undefined);
  const log = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    mocks.ai.mockResolvedValueOnce(response([{ ...pair, verdict: 'uncertain' }])).mockResolvedValueOnce(response([valid('entry')]));
    const { createVocabularyTelemetry } = await import('@/lib/learning/vocabulary-telemetry');
    const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
    const telemetry = createVocabularyTelemetry();
    await verifyVocabularyMeanings([pair], 'es', 'pt-BR', { telemetry });
    await verifyVocabularyMeanings([pair], 'es', 'pt-BR', { telemetry });
    telemetry.finish();
    expect(log.mock.calls[0][1]).toMatchObject({ counts: { cache_miss: 1, memory_hit: 1 }, stages: {
      verify: { calls: 1, items: 1 }, recheck: { calls: 1, items: 1 }, cache_read: { calls: 2, items: 1 }
    } });
    expect(JSON.stringify(log.mock.calls)).not.toContain(pair.context);
    expect(JSON.stringify(log.mock.calls)).not.toContain(pair.lemma);
  } finally { log.mockRestore(); }
});
