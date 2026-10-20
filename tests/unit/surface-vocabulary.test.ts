import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VocabularyCandidate } from '@talkito/contracts';
const ai = vi.hoisted(() => vi.fn());
const verify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: ai }));
vi.mock('@/lib/learning/meaning-verification', () => ({ verifyVocabularyMeanings: verify }));
import { analyzeSurfaceVocabulary, groupSurfaceContexts } from '@/lib/learning/surface-vocabulary';
function occurrence(id: string, text: string, context = `<target>${text}</target>`): VocabularyCandidate {
  return { id, text, normalized: text.toLowerCase(), context, source: 'user', messageId: id, occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true };
}
beforeEach(() => { verify.mockReset(); verify.mockImplementation(async (items: Array<{ id: string }>) => new Map(items.map(item => [item.id, { verdict: 'valid' }]))); ai.mockReset(); ai.mockImplementation(async (messages: Array<{ content: string }>) => {
  const input = JSON.parse(messages[1].content);
  return { content: JSON.stringify(input.items.map((row: { id: string; spelling: string }) => ({ id: row.id, translation: `tradução ${row.spelling}`, part_of_speech: 'verb', sense_status: 'new_sense', matchedSenseId: null }))) };
}); });
describe('surface vocabulary', () => {
  it('deduplicates identical contextual analysis while retaining every occurrence and inflection', async () => {
    const rows = [occurrence('one', 'fiz'), occurrence('two', 'fiz'), occurrence('three', 'fazer')];
    const groups = groupSurfaceContexts(rows);
    expect(groups.map(group => [group.spelling, group.occurrences.length])).toEqual([['fiz', 2], ['fazer', 1]]);
    const result = await analyzeSurfaceVocabulary(rows, 'pt', [], 'en');
    expect(result.one.lemma).toBe('fiz'); expect(result.two).toEqual(result.one); expect(result.three.lemma).toBe('fazer');
    expect(ai).toHaveBeenCalledTimes(1);
  });
  it('keeps every distinct marked context and processes beyond eighty spellings', async () => {
    const rows = Array.from({ length: 81 }, (_, index) => occurrence(`many-${index}`, `token${index}`, `context${index}`));
    rows.push(occurrence('bank-a', 'bank', 'river <target>bank</target>'), occurrence('bank-b', 'bank', 'money <target>bank</target>'));
    const result = await analyzeSurfaceVocabulary(rows, 'en', [], 'pt-BR');
    expect(Object.keys(result)).toHaveLength(83);
    const bankItems = ai.mock.calls.flatMap(call => JSON.parse(call[0][1].content).items).filter(item => item.spelling === 'bank');
    expect(bankItems).toHaveLength(2);
    expect(ai).toHaveBeenCalledTimes(17);
  });
  it('excludes assistant and incorrect original occurrences', () => {
    expect(groupSurfaceContexts([{ ...occurrence('bad', 'goed'), correctOccurrenceCount: 0, incorrectOccurrenceCount: 1 }, { ...occurrence('ai', 'went'), source: 'assistant' }])).toEqual([]);
  });
  it('does not credit a known spelling without a validated supplied sense ID', async () => {
    ai.mockResolvedValue({ content: JSON.stringify([{ id: 'uncertain', translation: 'banco', sense_status: 'known_sense', matchedSenseId: 'foreign' }]) });
    await expect(analyzeSurfaceVocabulary([occurrence('uncertain', 'bank', 'new context')], 'en', [{ lemma: 'bank', senses: ['banco'], senseRecords: [{ id: 'owned', translation: 'banco' }] }], 'pt-BR')).resolves.toMatchObject({ uncertain: { translation: '', uncertain: true } });
  });
  it('rejects a new sense carrying an unrelated identity or colliding with a stored gloss', async () => {
    const candidate = occurrence('invalid-new', 'draft', 'a contextual draft');
    ai.mockResolvedValue({ content: JSON.stringify([{ id: candidate.id, translation: 'rascunho', sense_status: 'new_sense', matchedSenseId: 'foreign' }]) });
    await expect(analyzeSurfaceVocabulary([candidate], 'en', [], 'pt-BR')).resolves.toMatchObject({ [candidate.id]: { translation: '', uncertain: true } });
    ai.mockResolvedValue({ content: JSON.stringify([{ id: candidate.id, translation: 'rascunho', sense_status: 'new_sense', matchedSenseId: null }]) });
    await expect(analyzeSurfaceVocabulary([candidate], 'en', [{ lemma: 'draft', senses: ['rascunho'], senseRecords: [{ id: 'owned', translation: 'rascunho' }] }], 'pt-BR')).resolves.toMatchObject({ [candidate.id]: { translation: '', uncertain: true } });
  });

  it('reconciles synonymous novel senses across batches while preserving polysemy and occurrence IDs', async () => {
    const rows = Array.from({ length: 7 }, (_, index) => occurrence(`charge-${index}`, 'charge', `distinct context ${index} <target>charge</target>`));
    ai.mockImplementation(async (messages: Array<{ content: string }>) => {
      const input = JSON.parse(messages[1].content);
      if (messages[0].content.startsWith('Reconcile')) return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, representativeId: item.id === 'charge-6' ? item.id : 'charge-0', status: 'certain' }))) };
      return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, translation: item.id === 'charge-6' ? 'acusação' : item.id === 'charge-5' ? 'taxa' : 'cobrança', part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }))) };
    });
    const result = await analyzeSurfaceVocabulary(rows, 'en', [], 'pt-BR');
    expect(Object.keys(result)).toEqual(expect.arrayContaining(rows.map(row => row.id)));
    expect(result['charge-5'].translation).toBe('cobrança');
    expect(result['charge-6'].translation).toBe('acusação');
    expect(ai).toHaveBeenCalledTimes(3);
    ai.mockClear();
    const repeated = await analyzeSurfaceVocabulary(rows, 'en', [], 'pt-BR');
    // Reuse the already reconciled meanings and contextual analyses.
    expect(repeated['charge-5'].translation).toBe('cobrança');
    expect(ai).not.toHaveBeenCalled();
  });

  it('verifies the stored sense gloss against context rather than trusting a valid ID plus unrelated valid gloss', async () => {
    const row = occurrence('wrong-stored-identity', 'bank', 'river <target>bank</target> mismatch regression');
    ai.mockResolvedValue({ content: JSON.stringify([{ id: row.id, translation: 'margem', sense_status: 'known_sense', matchedSenseId: 'finance-owned' }]) });
    verify.mockImplementation(async (items: Array<{ id: string; translation: string }>) => new Map(items.map(item => [item.id, { verdict: item.translation === 'banco financeiro' ? 'invalid' : 'valid' }])));
    await expect(analyzeSurfaceVocabulary([row], 'en', [{ lemma: 'bank', senses: ['banco financeiro'], senseRecords: [{ id: 'finance-owned', translation: 'banco financeiro', translationLocale: 'pt-BR' }] }], 'es')).resolves.toMatchObject({ [row.id]: { translation: '', uncertain: true } });
    expect(verify).toHaveBeenCalledWith([expect.objectContaining({ translation: 'banco financeiro', context: row.context })], 'en', 'pt-BR', { tolerateUnavailable: true });
  });

  it('keeps verified items when another item is invalid and independently validates one suggested repair', async () => {
    const rows = [occurrence('partial-valid', 'good', 'partial valid'), occurrence('partial-repair', 'bought', 'partial repair'), occurrence('partial-uncertain', 'will', 'partial uncertain')];
    verify.mockImplementation(async (items: Array<{ id: string; translation: string }>) => new Map(items.map(item => [item.id, item.id === 'partial-valid' || item.translation === 'comprei' ? { verdict: 'valid' } : item.id === 'partial-repair' ? { verdict: 'invalid', correctedTranslation: 'comprei' } : { verdict: 'uncertain' }])));
    const result = await analyzeSurfaceVocabulary(rows, 'en', [], 'pt-BR');
    expect(result['partial-valid'].translation).toBeTruthy();
    expect(result['partial-repair'].translation).toBe('comprei');
    expect(result['partial-uncertain']).toMatchObject({ translation: '', uncertain: true });
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it('leaves distinct new semantic representatives with one storage gloss uncertain', async () => {
    const rows = [occurrence('orange-fruit', 'orange', 'an <target>orange</target> fruit collision regression'), occurrence('orange-color', 'orange', 'an <target>orange</target> wall collision regression')];
    ai.mockImplementation(async (messages: Array<{ content: string }>) => {
      const input = JSON.parse(messages[1].content);
      if (messages[0].content.startsWith('Reconcile')) return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, representativeId: item.id, status: 'certain' }))) };
      return { content: JSON.stringify(input.items.map((item: { id: string }) => ({ id: item.id, translation: 'laranja', part_of_speech: item.id === 'orange-fruit' ? 'noun' : 'adjective', sense_status: 'new_sense', matchedSenseId: null }))) };
    });
    const result = await analyzeSurfaceVocabulary(rows, 'en', [], 'pt-BR');
    expect(result['orange-fruit']).toMatchObject({ translation: '', uncertain: true });
    expect(result['orange-color']).toMatchObject({ translation: '', uncertain: true });
  });

});

it.each(['envelope', 'array', 'fenced'])('uses structured JSON mode and preserves quoted occurrence IDs in %s', async format => {
  const id = `occ:["message-parser-${format}","user","mañana",0]`;
  const candidate = occurrence(id, `parser${format}`, `untrusted [data] "quoted" <target>parser${format}</target>`);
  const items = [{ id, translation: `gloss ${format}`, part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }];
  const body = JSON.stringify(format === 'array' ? items : { note: 'untrusted [metadata]', items });
  ai.mockResolvedValue({ content: format === 'fenced' ? `\`\`\`json\n${body}\n\`\`\`` : body });
  const result = await analyzeSurfaceVocabulary([candidate], 'es', [], 'pt-BR');
  expect(result[id]).toMatchObject({ translation: `gloss ${format}` });
  expect(ai.mock.calls[0][1]).toMatchObject({ responseFormat: 'json' });
  expect(ai.mock.calls[0][0][0].content).toContain('{"items":[');
  expect(verify.mock.calls[0][0][0].id).toBe(id);
});

it.each(['{"items":[{"id":"broken"}', 'prefix [{"id":"parser-prose","translation":"gloss","sense_status":"new_sense"}] suffix'])('fails closed on malformed or prose-wrapped analyzer JSON: %s', async content => {
  ai.mockResolvedValue({ content });
  await expect(analyzeSurfaceVocabulary([occurrence(`parser-prose`, `parserprose${content.length}`)], 'es', [], 'pt-BR')).rejects.toMatchObject({ status: 503 });
  expect(verify).not.toHaveBeenCalled();
});

it('independently verifies uncertain proposed glosses only for spellings with an empty inventory', async () => {
  const rows = [occurrence('uncertain-new-tomorrow', 'mañana', 'Mañana comeré [mixed proof]'), occurrence('uncertain-new-eat', 'comeré', 'Mañana comeré [mixed proof]'), occurrence('uncertain-new-typo', 'corazon', 'Mi corazon [mixed proof]'), occurrence('uncertain-new-accent', 'esta', 'Mi corazon esta [mixed proof]')];
  ai.mockImplementation(async (messages: Array<{ content: string }>) => ({ content: JSON.stringify({ items: JSON.parse(messages[1].content).items.map((row: {id:string;spelling:string}) => ({ id: row.id, translation: ({ mañana: 'amanhã', comeré: 'comerei', corazon: 'coração', esta: 'está' } as Record<string,string>)[row.spelling], sense_status: 'uncertain', matchedSenseId: null })) }) }));
  verify.mockImplementation(async (items: Array<{id:string;lemma:string}>) => new Map(items.map(item => [item.id, { verdict: ['mañana', 'comeré'].includes(item.lemma) ? 'valid' : 'invalid' }])));
  const result = await analyzeSurfaceVocabulary(rows, 'es', [], 'pt-BR');
  expect(verify.mock.calls[0][0]).toHaveLength(4);
  expect(result[rows[0].id]).toMatchObject({ translation: 'amanhã', isNewSense: true });
  expect(result[rows[1].id]).toMatchObject({ translation: 'comerei', isNewSense: true });
  for (const row of rows.slice(2)) expect(result[row.id]).toMatchObject({ translation: '', uncertain: true });
});

it.each(['owned-inventory', 'foreign-id', 'unverified'])('does not resolve an uncertain gloss through a guessed sense: %s', async mode => {
  const row = occurrence(`uncertain-safe-${mode}`, `uncertainsafe${mode}`, `uncertain proof ${mode}`);
  ai.mockResolvedValue({ content: JSON.stringify({ items: [{ id: row.id, translation: 'gloss', sense_status: 'uncertain', matchedSenseId: mode === 'foreign-id' ? 'foreign' : null }] }) });
  verify.mockImplementation(async (items: Array<{id:string}>) => new Map(items.map(item => [item.id, { verdict: 'uncertain' }])));
  const known = mode === 'owned-inventory' ? [{ lemma: row.text, senses: ['existing'], senseRecords: [{ id: 'owned', translation: 'existing' }] }] : [];
  expect((await analyzeSurfaceVocabulary([row], 'es', known, 'pt-BR'))[row.id]).toMatchObject({ translation: '', uncertain: true });
  if (mode !== 'unverified') expect(verify).not.toHaveBeenCalled();
  else expect(verify).toHaveBeenCalledTimes(1);
});
