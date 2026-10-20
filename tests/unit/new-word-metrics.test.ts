import { describe, expect, it } from 'vitest';
import { newSpellingCredit } from '../../lib/learning/new-word-metrics';
const curriculum = (targets?: unknown) => ({ selected_word_count: 9, configuration_json: JSON.stringify({ vocabularyLearningPolicy: 'sense-curriculum-v1', curriculumTargets: targets }) });
describe('new spelling credit', () => {
  it('counts registered targets once per new word and excludes meanings', () => {
    expect(newSpellingCredit(curriculum([{ kind: 'new_word', wordId: 'a' }, { kind: 'new_word', wordId: 'a' }, { kind: 'new_sense', wordId: 'b' }]))).toBe(1);
  });
  it.each([undefined, null, {}, [{ kind: 'new_word' }], [{ kind: 'new_word', wordId: '' }], [{ kind: 'unknown', wordId: 'a' }]])('cannot establish spelling credit from malformed curriculum metadata %j', targets => {
    expect(newSpellingCredit(curriculum(targets))).toBe(0);
  });
  it.each([undefined, '{}', '{bad', 'null'])('preserves legacy selected counts for %s', configuration_json => {
    expect(newSpellingCredit({ configuration_json, selected_word_count: 2 })).toBe(2);
  });
});
