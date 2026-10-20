import { describe, expect, it } from 'vitest';
import { partitionConversationVocabulary } from '../../packages/contracts/src/vocabulary';

const message = (id: string, text: string, role = 'user') => ({ id, fields: { role, text } });
const known = [{ id: 'tambien', lemma: 'también', displayText: 'también', formsJson: '[]' }, { id: 'like', lemma: 'like', displayText: 'like', formsJson: '["likes"]' }];

describe('device vocabulary triage', () => {
  it('groups repeated words, preserves accents and recognizes all known forms', () => {
    const result = partitionConversationVocabulary([message('m1', 'También también likes LIKE café'), message('m2', 'también', 'assistant')], [], known, 'es');
    expect(result.known.map(item => item.id)).toEqual(['user:también', 'user:likes', 'user:like']);
    expect(result.known[0].correctOccurrenceCount).toBe(2);
    expect(result.fresh.map(item => item.id)).toEqual(['user:café']);
  });
  it('keeps contexts while grouping like regardless of its possible senses', () => {
    const result = partitionConversationVocabulary([message('m1', 'I like coffee'), message('m2', 'looks like a bird')], [], known, 'en');
    expect(result.known.find(item => item.normalized === 'like')?.correctOccurrenceCount).toBe(2);
    expect(result.fresh.some(item => item.normalized === 'like')).toBe(false);
  });
  it('does not merge si and sí and never credits a corrected spelling', () => {
    const result = partitionConversationVocabulary([message('m1', 'si sí tamben')], [{ fields: { message_id: 'm1', original_text: 'tamben', corrected_text: 'también' } }], [...known, { lemma: 'sí', displayText: 'sí' }], 'es');
    expect(result.fresh.map(item => item.normalized)).toEqual(['si']);
    expect(result.known.find(item => item.normalized === 'también')?.correctOccurrenceCount).toBe(0);
    expect(result.known.some(item => item.normalized === 'tamben')).toBe(false);
  });
  it('recognizes stored inflections and handles malformed form data', () => {
    const result = partitionConversationVocabulary([message('m1', 'worked working')], [], [{ lemma: 'work', displayText: 'work', formsJson: '{broken' }], 'en');
    expect(result.fresh).toEqual([]);
    expect(result.known).toHaveLength(2);
  });
});
