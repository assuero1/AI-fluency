import { expect, it } from 'vitest';
import { countUnassignedWordUses } from '@/lib/learning/word-usage-metrics';
const id = 'occ:["message","user","bank",1]';
const rows = [{ fields: { user_id: 'user', word_id: 'word', credited_occurrences: { [id]: { id, correct: true } } } }];
it('counts evidenced general uses once, independent from historical aggregate totals', () => {
  expect(countUnassignedWordUses([...rows, ...rows, { fields: { user_id: 'user', word_id: 'word', correct_use_count: 99 } }], 'user', 'word')).toBe(1);
});
it('excludes attributed, incorrect, malformed and foreign occurrences', () => {
  const sample = (entry: object, user_id = 'user') => ({ fields: { user_id, word_id: 'word', credited_occurrences: { [id]: entry } } });
  expect(countUnassignedWordUses([sample({correct:true,senseId:'sense'}),sample({correct:false}),sample({correct:true},'other'),sample({correct:true,id:'other'})], 'user', 'word')).toBe(0);
});
