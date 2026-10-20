import { normalizeVocabularySpelling } from './vocabulary';

export type VocabularyCurriculumStage = 'foundation' | 'expansion' | 'depth';
export type VocabularyCurriculumConfig = {
  version: string;
  expansionThreshold: number;
  depthThreshold: number;
  maxNewSensesPerSession: number;
  minimumPerformanceAttempts: number;
  minimumAccuracy: number;
};
/** Product hypotheses, not measured proficiency or CEFR boundaries. */
export const DEFAULT_VOCABULARY_CURRICULUM_CONFIG: Readonly<VocabularyCurriculumConfig> = Object.freeze({
  version: 'vocabulary-curriculum-v1', expansionThreshold: 300, depthThreshold: 1000,
  maxNewSensesPerSession: 1, minimumPerformanceAttempts: 10, minimumAccuracy: 0.7,
});
type TargetDetails = {
  targetId: string;
  spelling: string;
  /** Opaque semantic identity supplied by the validated proposal source. */
  senseId: string;
  translation: string;
  difficulty: 1 | 2 | 3;
  utility?: number;
  interest?: number;
  concrete?: boolean;
  /** Only supply comparable ranks from an identified, validated source. */
  frequency?: { rank: number; source: string };
};
export type LearningTarget = TargetDetails & (
  { kind: 'new_word' } |
  { kind: 'new_sense'; wordId: string; distinctnessValidated: boolean }
);
export type VocabularyCurriculumKnownWord = {
  wordId: string;
  spelling: string;
  senses: ReadonlyArray<{ senseId: string }>;
};
export type VocabularyCurriculumInput = {
  candidates: readonly LearningTarget[];
  /** Complete inventory in one profile/language scope, never a visible page. */
  knownWords: readonly VocabularyCurriculumKnownWord[];
  registeredWordCount?: number;
  informedLevel?: 'beginner' | 'intermediate' | 'advanced';
  performance?: { attemptCount: number; correctCount: number };
  limit?: number;
  config?: Readonly<VocabularyCurriculumConfig>;
};
export function vocabularyCurriculumStage(count: number, config = DEFAULT_VOCABULARY_CURRICULUM_CONFIG): VocabularyCurriculumStage {
  return count >= config.depthThreshold ? 'depth' : count >= config.expansionThreshold ? 'expansion' : 'foundation';
}
const unit = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, Math.min(1, value!)) : 0;

/** Pure selection: never invents semantic equivalence, translations or frequency. */
export function rankVocabularyLearningTargets(input: VocabularyCurriculumInput): LearningTarget[] {
  const config = input.config ?? DEFAULT_VOCABULARY_CURRICULUM_CONFIG;
  const stage = vocabularyCurriculumStage(input.registeredWordCount ?? input.knownWords.length, config);
  const limit = input.limit === undefined ? input.candidates.length : Math.max(0, Math.floor(input.limit));
  const knownById = new Map(input.knownWords.map(word => [word.wordId, word]));
  const knownSpellings = new Set(input.knownWords.map(word => normalizeVocabularySpelling(word.spelling)));
  const informedDifficulty = input.informedLevel === 'advanced' ? 3 : input.informedLevel === 'intermediate' ? 2 : 1;
  const performance = input.performance;
  const hasPerformance = performance && Number.isFinite(performance.attemptCount) && Number.isFinite(performance.correctCount)
    && performance.attemptCount > 0 && performance.correctCount >= 0 && performance.correctCount <= performance.attemptCount;
  const weak = hasPerformance && performance.correctCount / performance.attemptCount < config.minimumAccuracy;
  const confident = hasPerformance && performance.attemptCount >= config.minimumPerformanceAttempts && !weak;
  // Sparse/absent evidence uses informed level, capped at common material.
  const difficulty = weak ? 1 : Math.min(informedDifficulty, confident ? 3 : 2);
  const scored = input.candidates.filter(target => {
    const spelling = normalizeVocabularySpelling(target.spelling);
    if (!spelling || !target.senseId || !target.targetId || !target.translation.trim() || target.difficulty > difficulty) return false;
    if (target.kind === 'new_word') return !knownSpellings.has(spelling);
    const parent = knownById.get(target.wordId);
    return stage !== 'foundation' && difficulty >= 2 && target.distinctnessValidated === true && !!parent
      && normalizeVocabularySpelling(parent.spelling) === spelling
      && !parent.senses.some(sense => sense.senseId === target.senseId);
  }).map((target, index) => {
    const frequency = target.frequency;
    const frequencyScore = frequency?.source.trim() && Number.isFinite(frequency.rank) && frequency.rank > 0
      ? 1 / frequency.rank : 0;
    return { target, index, score: frequencyScore * 4 + unit(target.utility) * 3
      + unit(target.interest) * (stage === 'depth' ? 3 : 1)
      + (target.concrete && stage === 'foundation' ? 1 : 0) };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const words = scored.filter(item => item.target.kind === 'new_word');
  const senses = scored.filter(item => item.target.kind === 'new_sense');
  const ordered: typeof scored = [];
  // One focused sense after the first word; no useful sense is mandatory.
  let sensesAdded = 0;
  while (words.length || senses.length) {
    const word = words.shift();
    if (word) ordered.push(word);
    if (sensesAdded < Math.max(0, Math.floor(config.maxNewSensesPerSession))) {
      const sense = senses.shift();
      if (sense) { ordered.push(sense); sensesAdded++; }
    } else senses.length = 0;
  }
  const selected: LearningTarget[] = [];
  const seenSpellings = new Set<string>();
  for (const { target } of ordered) {
    const spelling = normalizeVocabularySpelling(target.spelling);
    if (selected.length >= limit) break;
    if (seenSpellings.has(spelling)) continue;
    seenSpellings.add(spelling);
    selected.push(target);
  }
  return selected;
}
