import { describe, expect, it } from 'vitest';
import { extractContextualVocabularyCandidates, extractUserVocabularyCandidates } from '@talkito/contracts';

describe('contextual vocabulary occurrence identities', () => {
  it('marks each target without changing the original message and keeps legacy extraction', () => {
    const text = 'Read a book, then book a room.';
    const messages = [{ id: 'message-a', fields: { role: 'user', text } }];
    const contextual = extractContextualVocabularyCandidates(messages, [], 'en').filter(candidate => candidate.normalized === 'book');
    expect(contextual.map(candidate => candidate.id)).toEqual([
      'occ:["message-a","user","book",1]', 'occ:["message-a","user","book",2]',
    ]);
    expect(contextual.map(candidate => candidate.context)).toEqual([
      'Read a <target>book</target>, then book a room.',
      'Read a book, then <target>book</target> a room.',
    ]);
    expect(messages[0].fields.text).toBe(text);
    const legacy = extractUserVocabularyCandidates(messages, [], 'en').find(candidate => candidate.id === 'user:book');
    expect(legacy?.occurrenceCount).toBe(2);
  });

  it('preserves separate IDs for the same spelling in separate messages', () => {
    const messages = ['a', 'b'].map(id => ({ id, fields: { role: 'user', text: 'book' } }));
    expect(extractContextualVocabularyCandidates(messages, [], 'en').map(candidate => candidate.id))
      .toEqual(['occ:["a","user","book",1]', 'occ:["b","user","book",1]']);
  });

  it('keeps corrected replacements as selectable occurrences without mastery credit', () => {
    const candidates = extractContextualVocabularyCandidates([{ id: 'a', fields: { role: 'user', text: 'He workes here' } }],
      [{ fields: { message_id: 'a', original_text: 'workes', corrected_text: 'works' } }], 'en');
    expect(candidates.some(candidate => candidate.normalized === 'workes')).toBe(false);
    expect(candidates.find(candidate => candidate.normalized === 'works')).toMatchObject({ correctOccurrenceCount: 0, incorrectOccurrenceCount: 1 });
  });
});
