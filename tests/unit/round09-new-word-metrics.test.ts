import { describe, expect, it } from 'vitest';
import { summarizeDayPractice } from '../../lib/learning/quests';

const now = new Date('2026-10-19T12:00:00Z');
function summary(kinds?: ('new_word' | 'new_sense')[]) {
  const fields = {
    status: 'completed', type: 'new_words', ended_at: now.toISOString(), selected_word_count: 2,
    configuration_json: kinds ? JSON.stringify({ vocabularyLearningPolicy: 'sense-curriculum-v1', curriculumTargets: kinds.map((kind, index) => ({ wordId: `fixture-word-${index}`, senseId: `fixture-sense-${index}`, kind })) }) : '{}',
  };
  return summarizeDayPractice({ userId: 'fixture-owner', profileId: 'fixture-profile', timeZone: 'UTC', quota: 10, conversations: [], sessions: [{ id: 'fixture-session', fields }], words: [], now });
}
describe('round09 new spelling metrics', () => {
  it('keeps historical untyped sessions compatible', () => expect(summary().newWordsToday).toBe(2));
  it('credits only new spellings in a mixed curriculum session', () => expect(summary(['new_word', 'new_sense']).newWordsToday).toBe(1));
  it('credits zero new spellings when a curriculum session taught only meanings', () => expect(summary(['new_sense', 'new_sense']).newWordsToday).toBe(0));
});
