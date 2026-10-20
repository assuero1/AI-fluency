import { expect, it } from 'vitest';
import { vocabularyWireItems, vocabularyAnalysisBatches } from '@/lib/learning/vocabulary-wire';
it('compresses only transport IDs and repeated exact contexts, preserving accents and original IDs', () => {
  const context = 'A marked sentence with accents: Mañana, coração, café. '.repeat(4);
  const input = [{ id: 'occ:["message","user","mañana",1]', spelling: 'mañana', context },
    { id: 'occ:["message","user","café",1]', spelling: 'café', context }];
  const wire = vocabularyWireItems(input);
  expect(wire.items.map(row => row.id)).toEqual(['i0', 'i1']);
  expect(wire.contexts).toEqual({ c0: context });
  expect(wire.restore([{ id: 'i1', translation: 'café' }, { id: 'i0', translation: 'amanhã' }])).toEqual([
    { id: input[1].id, translation: 'café' }, { id: input[0].id, translation: 'amanhã' }]);
  expect(input[0].context).toBe(context);
});
it.each([[{ id: 'foreign' }], [{ id: 'i0' }, { id: 'i0' }], [{}], [null]])('rejects corrupt response identities: %j', (...rows) => {
  const wire = vocabularyWireItems([{ id: 'original' }]);
  expect(() => wire.restore(rows)).toThrow();
});
it('bounds batches without discarding or truncating long contexts', () => {
  const items = Array.from({ length: 17 }, (_, index) => ({ id: `${index}`, context: 'short' }));
  expect(vocabularyAnalysisBatches(items).map(batch => batch.length)).toEqual([8, 8, 1]);
  const long = [...items, { id: 'long', context: 'á'.repeat(6000) }, ...items];
  expect(vocabularyAnalysisBatches(long).flat()).toEqual(long);
  expect(vocabularyAnalysisBatches(long).some(batch => batch.length === 1 && batch[0].id === 'long')).toBe(true);
});
