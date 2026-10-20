import { describe, expect, it } from 'vitest';
import { isVocabularyInflectionOf, partitionVocabularyCandidates, type VocabularyCandidate } from '../../packages/contracts/src/vocabulary';

describe('AUD-011 conservative known vocabulary inflections', () => {
  it.each([['goes', 'go'], ['worked', 'work'], ['working', 'work'], ['houses', 'house'], ['boxes', 'box']])('recognizes %s from %s', (surface, lemma) => {
    expect(isVocabularyInflectionOf(surface, lemma, 'en-US')).toBe(true);
  });
  it('rejects workes as a form of work', () => {
    expect(isVocabularyInflectionOf('workes', 'work', 'en')).toBe(false);
  });
  it('keeps invalid forms fresh while preserving exact persisted spellings', () => {
    const candidates = ['workes', 'worked', 'working', 'houses', 'boxes', 'goes', 'custom-form'].map((normalized) => ({ id: normalized, normalized } as VocabularyCandidate));
    const result = partitionVocabularyCandidates(candidates, ['work', 'house', 'box', 'go'].map((lemma) => ({ lemma, displayText: lemma, formsJson: lemma === 'work' ? '["custom-form"]' : '[]' })), 'en');
    expect(result.fresh.map((item) => item.normalized)).toEqual(['workes']);
    expect(result.known).toHaveLength(6);
  });
});
