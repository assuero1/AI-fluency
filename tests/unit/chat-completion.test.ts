import { describe, expect, it } from 'vitest';
import { buildHuntCompletion, parseShortChatAssessment } from '@talkito/contracts';
const hunts = [{ wordId: 'book', lemma: 'book', translation: 'livro', forms: [] }, { wordId: 'cafe', lemma: 'café', translation: 'café', forms: [] }];
const msg = (id: string, text: string, role = 'user', channel = 'practice') => ({ id, fields: { role, text, channel } });
describe('local hunt completion', () => {
  it('counts repeated selected words, respects accents and ignores assistant/teacher text', () => {
    const { preview, plan } = buildHuntCompletion({ huntWords: hunts, language: 'en', messages: [msg('a', 'Book book, books and café cafe. Table.'), msg('b', 'book', 'assistant'), msg('c', 'book', 'user', 'teacher')], corrections: [] });
    expect(preview.counts.map(row => [row.wordId, row.correctUseCount])).toEqual([['book', 2], ['cafe', 1]]);
    expect(preview.messageIds).toEqual(['a']); expect(plan.unknown).toEqual([]);
  });
  it('does not credit corrected occurrences or a replacement invented by the assistant', () => {
    const { preview } = buildHuntCompletion({ huntWords: hunts, language: 'en', messages: [msg('a', 'I book yesterday.'), msg('b', 'I read a book.')], corrections: [{ fields: { message_id: 'a', original_text: 'book', corrected_text: 'booked' } }] });
    expect(preview.counts[0].observedCount).toBe(2); expect(preview.counts[0].correctUseCount).toBe(1);
    expect(preview.counts[0].occurrenceIds).toHaveLength(2);
  });
  it('counts nothing when no words were proposed', () => expect(buildHuntCompletion({ huntWords: [], language: 'es', messages: [msg('a', 'book café')]}).preview.counts).toEqual([]));
});
const assessment = { correction_score: 8, fluency_score: 7, strengths: 'Você explicou sua rotina.', weaknesses: 'Atenção ao passado.', recommended_focus: 'Conte como foi ontem.', recurring_errors: ['passado'], suggested_topics: [] };
describe('real assessment or none', () => {
  it.each(['{}', 'null', 'invalid', JSON.stringify({ ...assessment, strengths: '' }), JSON.stringify({ ...assessment, fluency_score: '8' }), JSON.stringify({ ...assessment, correction_score: 99 }), JSON.stringify({ ...assessment, recommended_focus: 'a'.repeat(501) }), JSON.stringify({ ...assessment, strengths: 'palavra '.repeat(71) })])('rejects incomplete/malformed output without a fallback: %s', text => expect(parseShortChatAssessment(text)).toBeNull());
  it('keeps real results', () => expect(parseShortChatAssessment(JSON.stringify(assessment))).toEqual(assessment));
});
