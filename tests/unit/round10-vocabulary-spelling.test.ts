import { beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const ai = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: ai }));
vi.mock('@/lib/learning/meaning-verification-store', () => ({ readMeaningVerdicts: async () => [], writeMeaningVerdicts: async () => {} }));
beforeEach(() => { vi.resetModules(); ai.mockReset(); });
it.each([
  ['manana', 'amanhã', 'Hasta manana', 'invalid'],
  ['corazon', 'coração', 'Mi corazon late', 'invalid'],
  ['fruutas', 'frutas', 'Como fruutas', 'invalid'],
  ['si', 'sim', 'Dijo que si', 'invalid'],
  ['papa', 'papai', 'Mi papa llegó', 'invalid'],
  ['si', 'se', 'Si llueve, me quedo', 'valid'],
  ['sí', 'sim', 'Dijo que sí', 'valid'],
  ['papa', 'batata', 'Como una papa', 'valid'],
  ['papá', 'papai', 'Mi papá llegó', 'valid'],
  ['mañana', 'amanhã', 'Hasta mañana', 'valid']
])('requires a separate contextual spelling approval for %s', async (lemma, translation, context, spellingVerdict) => {
  const item = { id: 'item', lemma, translation, context };
  ai.mockResolvedValue({ content: JSON.stringify({ items: [{ ...item, verdict: 'valid', spellingVerdict }] }) });
  const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  expect((await verifyVocabularyMeanings([item], 'es')).get(item.id)?.verdict).toBe(spellingVerdict);
});
it.each([undefined, 'uncertain', true])('fails closed when spelling approval is %s', async spellingVerdict => {
  const item = { id: 'item', lemma: 'manana', translation: 'amanhã' };
  ai.mockResolvedValue({ content: JSON.stringify({ items: [{ ...item, verdict: 'valid', spellingVerdict }] }) });
  const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  expect((await verifyVocabularyMeanings([item], 'es')).get(item.id)?.verdict).toBe('uncertain');
});
it('invalidates semantic-only approvals while preserving canonical Unicode equivalence', async () => {
  const { meaningContentKey, MEANING_VERIFICATION_PROMPT } = await import('@/lib/learning/meaning-verification');
  const item = { id: 'item', lemma: 'mañana', translation: 'amanhã' };
  const legacyKey = createHash('sha256').update(JSON.stringify([6, 'es', 'pt-BR', item.lemma, item.translation, ''])).digest('hex');
  expect(meaningContentKey(item, 'es', 'pt-BR')).not.toBe(legacyKey);
  expect(meaningContentKey({ ...item, lemma: item.lemma.normalize('NFD') }, 'es', 'pt-BR')).toBe(meaningContentKey(item, 'es', 'pt-BR'));
  expect(MEANING_VERIFICATION_PROMPT).toContain('spellingVerdict');
});

it('never overturns an exact first-pass spelling rejection during an independent meaning recheck', async () => {
  const item = { id: 'accent-rejected', lemma: 'esta', translation: 'está', context: 'Mi corazon esta tranquilo.' };
  ai.mockResolvedValueOnce({ content: JSON.stringify({ items: [{ ...item, verdict: 'valid', spellingVerdict: 'invalid', reason: 'Context requires está' }] }) })
    .mockResolvedValueOnce({ content: JSON.stringify({ items: [{ ...item, verdict: 'valid', spellingVerdict: 'valid', reason: 'Incorrect flip' }] }) });
  const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  expect((await verifyVocabularyMeanings([item], 'es')).get(item.id)?.verdict).toBe('invalid');
  expect(ai).toHaveBeenCalledTimes(1);
});

it('rechecks missing spelling evidence and semantic disputes while preserving a rejected sibling', async () => {
  const items = [{ id: 'rejected', lemma: 'corazon', translation: 'coração' }, { id: 'missing', lemma: 'mañana', translation: 'amanhã' }, { id: 'semantic', lemma: 'comeré', translation: 'comerei' }];
  ai.mockResolvedValueOnce({ content: JSON.stringify({ items: [{ ...items[0], verdict: 'valid', spellingVerdict: 'invalid' }, { ...items[1], verdict: 'valid' }, { ...items[2], verdict: 'invalid', spellingVerdict: 'valid' }] }) })
    .mockResolvedValueOnce({ content: JSON.stringify({ items: items.slice(1).map(item => ({ ...item, verdict: 'valid', spellingVerdict: 'valid' })) }) });
  const { verifyVocabularyMeanings } = await import('@/lib/learning/meaning-verification');
  const result = await verifyVocabularyMeanings(items, 'es');
  expect(result.get('rejected')?.verdict).toBe('invalid');
  expect(result.get('missing')?.verdict).toBe('valid');
  expect(result.get('semantic')?.verdict).toBe('valid');
  expect(JSON.parse(ai.mock.calls[1][0][1].content).items.map((item: {id:string}) => item.id)).toEqual(['missing', 'semantic']);
});
