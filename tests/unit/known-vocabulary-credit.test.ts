import { expect, it } from 'vitest';
import { knownVocabularyCreditConfirmed } from '@/lib/learning/known-vocabulary-credit';
const input = { wordId: 'word', conversationId: 'chat', forms: ['bank'], observedCount: 1, correctUseCount: 1,
  correctionCount: 0, usedAt: '2026-10-20T10:00:00Z', firstUsedAt: '2026-10-20T09:00:00Z', desiredSenseUses: 0,
  occurrences: [{ id: 'occ:one', correct: true }] };
const fields = { word_id: 'word', conversation_id: 'chat', forms_json: '["bank"]', observed_count: 1,
  correct_use_count: 1, correction_count: 0, first_used_at: input.firstUsedAt, last_used_at: input.usedAt,
  credited_occurrences: JSON.stringify({ 'occ:one': { correct: true, senseId: 'preserved-sense' } }) };
it('skips already confirmed credits while preserving any resolved sense', () => {
  expect(knownVocabularyCreditConfirmed(fields, input)).toBe(true);
  expect(knownVocabularyCreditConfirmed({ ...fields, credited_occurrences: { 'occ:one': { correct: true } } }, input)).toBe(true);
});
it.each([
  { word_id: 'foreign' }, { conversation_id: 'foreign' }, { forms_json: '[]' }, { observed_count: 0 },
  { correct_use_count: 0 }, { first_used_at: input.usedAt }, { last_used_at: input.firstUsedAt },
  { credited_occurrences: '{}' }, { credited_occurrences: 'bad JSON' },
  { credited_occurrences: { 'occ:one': { correct: false } } }, { last_used_at: null },
])('does not skip an incomplete or incompatible durable credit: %j', change => {
  expect(knownVocabularyCreditConfirmed({ ...fields, ...change }, input)).toBe(false);
});
