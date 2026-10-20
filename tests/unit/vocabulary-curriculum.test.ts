import { describe, expect, it } from 'vitest';
import { rankVocabularyLearningTargets, vocabularyCurriculumStage, type LearningTarget } from '../../packages/contracts/src/vocabulary-curriculum';
const word = (spelling: string, extra = {}): LearningTarget => ({ kind: 'new_word', targetId: spelling, spelling, senseId: `${spelling}:1`, translation: spelling, difficulty: 1, ...extra });
const sense = (senseId = 'bank:2', extra = {}): LearningTarget => ({ kind: 'new_sense', targetId: senseId, wordId: 'bank', spelling: 'bank', senseId, translation: 'river edge', difficulty: 2, distinctnessValidated: true, ...extra });
const knownWords = [{ wordId: 'bank', spelling: 'bank', senses: [{ senseId: 'bank:1' }] }];
const ready = { knownWords, registeredWordCount: 500, informedLevel: 'intermediate' as const, performance: { attemptCount: 20, correctCount: 18 } };
describe('provisional vocabulary curriculum', () => {
  it('uses provisional count thresholds without assigning CEFR', () => {
    expect([0, 299, 300, 999, 1000].map(count => vocabularyCurriculumStage(count))).toEqual(['foundation', 'foundation', 'expansion', 'expansion', 'depth']);
  });
  it('keeps registration separate from mastery and requires evidence for harder material', () => {
    for (const performance of [{ attemptCount: 2, correctCount: 0 }, { attemptCount: 20, correctCount: 5 }]) {
      expect(rankVocabularyLearningTargets({ ...ready, registeredWordCount: 5000, performance, candidates: [sense(), word('easy'), word('hard', { difficulty: 3 })] }).map(x => x.targetId)).toEqual(['easy']);
    }
  });
  it('uses informed level conservatively when performance is absent or sparse', () => {
    for (const performance of [undefined, { attemptCount: 2, correctCount: 2 }]) {
      expect(rankVocabularyLearningTargets({ ...ready, performance, candidates: [sense(), word('hard', { difficulty: 3 })] })).toEqual([sense()]);
    }
  });
  it('respects informed beginner level even with strong performance and large inventory', () => {
    expect(rankVocabularyLearningTargets({ ...ready, registeredWordCount: 1000, informedLevel: 'beginner', candidates: [sense(), word('easy')] })).toEqual([word('easy')]);
  });
  it('excludes known spellings and registered senses, including normalized spellings', () => {
    expect(rankVocabularyLearningTargets({ ...ready, candidates: [word(' BANK '), sense('bank:1'), sense()] })).toEqual([sense()]);
  });
  it('requires a known parent word and explicit semantic validation for a new sense', () => {
    expect(rankVocabularyLearningTargets({ ...ready, candidates: [sense('x', { wordId: 'missing' }), sense('y', { distinctnessValidated: false })] })).toEqual([]);
  });
  it('introduces at most one sense, filling remaining slots with words', () => {
    const result = rankVocabularyLearningTargets({ ...ready, limit: 3, candidates: [sense(), sense('bank:3'), word('one'), word('two')] });
    expect(result.map(x => x.kind)).toEqual(['new_word', 'new_sense', 'new_word']);
    expect(new Set(result.map(x => x.spelling)).size).toBe(3);
  });
  it('keeps foundation sessions focused on words and supports versioned mixture settings', () => {
    expect(rankVocabularyLearningTargets({ ...ready, registeredWordCount: 299, candidates: [sense(), word('easy')] })).toEqual([word('easy')]);
    expect(rankVocabularyLearningTargets({ ...ready, config: { version: 'test-v2', expansionThreshold: 300, depthThreshold: 1000, maxNewSensesPerSession: 0, minimumPerformanceAttempts: 10, minimumAccuracy: 0.7 }, candidates: [sense(), word('easy')] })).toEqual([word('easy')]);
  });
  it('does not force a sense or infer it from a different translation', () => {
    expect(rankVocabularyLearningTargets({ ...ready, candidates: [word('one'), word('two')] })).toEqual([word('one'), word('two')]);
  });
  it('ranks useful, concrete words first in foundation, preserves ties and never fabricates frequency', () => {
    const candidates = [word('a'), word('b', { concrete: true }), word('c', { utility: 1 }), word('d')];
    expect(rankVocabularyLearningTargets({ knownWords: [], candidates }).map(x => x.spelling)).toEqual(['c', 'b', 'a', 'd']);
    expect(candidates[0]).not.toHaveProperty('frequency');
  });
  it('uses sourced frequency and interests and permits advanced candidates only with evidence', () => {
    const candidates = [word('a', { difficulty: 3 }), word('b', { difficulty: 3, interest: 1 }), word('c', { frequency: { rank: 5, source: 'validated-corpus' } })];
    expect(rankVocabularyLearningTargets({ ...ready, registeredWordCount: 1000, informedLevel: 'advanced', candidates }).map(x => x.spelling)).toEqual(['b', 'c', 'a']);
  });
  it('deduplicates normalized spellings, does not merge inflections, and honors zero limit', () => {
    const candidates = [word('fazer'), word(' FAZER '), word('fiz')];
    expect(rankVocabularyLearningTargets({ knownWords: [], candidates })).toEqual([candidates[0], candidates[2]]);
    expect(rankVocabularyLearningTargets({ knownWords: [], candidates, limit: 0 })).toEqual([]);
  });
});
