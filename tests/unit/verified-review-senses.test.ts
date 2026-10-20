import { beforeEach, describe, expect, it, vi } from 'vitest';
const verify = vi.hoisted(() => vi.fn());
vi.mock('../../lib/learning/meaning-verification', () => ({ verifyVocabularyMeanings: verify }));
import { selectVerifiedReviewSenses } from '../../lib/learning/verified-review-senses';
const words = [{ id: 'bank', fields: { lemma: 'bank', display_text: 'bank' } }, { id: 'cat', fields: { lemma: 'cat', display_text: 'cat', translation: 'gato' } }] as never;
const senses = new Map([['bank', [{ id: 'money', fields: { translation: 'banco', review_state: 'review', review_streak: 8 } }, { id: 'wrong', fields: { translation: 'banana', review_state: 'new' } }, { id: 'river', fields: { translation: 'margem', review_state: 'review' } }]]]) as never;
describe('review filters meanings without blocking the entire session', () => {
 beforeEach(() => { verify.mockReset(); });
 it('preserves two legitimate meanings and progress while excluding a wrong secondary meaning', async () => {
  verify.mockImplementation(async (items) => new Map(items.map((item: {id:string;translation:string}) => [item.id, {verdict: item.translation === 'banana' ? 'invalid' : 'valid'}])));
  const result = await selectVerifiedReviewSenses(words, senses, 'en', 'pt-BR');
  expect(result.words).toHaveLength(2);
  expect(result.sensesByWord.get('bank')?.map(s => s.id)).toEqual(['money','river']);
  expect(result.sensesByWord.get('bank')?.[0].fields.review_streak).toBe(8);
  expect((senses as Map<string, unknown[]>).get('bank')).toHaveLength(3);
 });
 it('excludes an uncertain word but keeps another approved legacy word', async () => {
  verify.mockImplementation(async (items) => new Map(items.map((item: {id:string;lemma:string}) => [item.id, {verdict: item.lemma === 'bank' ? 'uncertain' : 'valid'}])));
  const result = await selectVerifiedReviewSenses(words, senses, 'en', 'pt-BR');
  expect(result.words.map(w => w.id)).toEqual(['cat']);
  expect(result.sensesByWord.get('cat')?.[0].fields.translation).toBe('gato');
 });
});
