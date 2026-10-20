export type NewWordsSessionView = 'preparing' | 'resume' | 'resume-complete' | 'practice' | 'complete';

export const NEW_WORDS_ANSWER_MAX_LENGTH = 300;
export const NEW_WORDS_RESULT_MESSAGE = 'Energia máxima (100%)! Suas novas palavras estão vivas no seu vocabulário.';

export type NewWordPreview = {
  kind?: 'new_word' | 'new_sense';
  explanation?: string;
  knownMeaning?: string;
  wordId: string;
  senseId: string;
  lemma: string;
  translation: string;
  partOfSpeech: string;
};

export type NewWordsSentence = {
  id: string;
  sessionId?: string;
  targetWordId: string;
  targetSenseId?: string;
  sentence: string;
  translation: string;
  audioText: string;
  supportWords?: { text: string; translation: string }[];
  position?: number;
};

export type NewWordsJudgment = {
  verdict: 'correct' | 'acceptable' | 'minor_error' | 'incorrect';
  feedback: string;
  correctedTranslation: string;
  newSenseTranslation?: string;
};

export type NewWordRarity = 'essential' | 'native_expression' | 'power_word';

export type NewWordRarityMeta = {
  rarity: NewWordRarity;
  label: string;
  icon: 'badge-essential' | 'badge-native' | 'badge-power';
  description: string;
};

const RARITIES: Record<NewWordRarity, NewWordRarityMeta> = {
  essential: {
    rarity: 'essential', label: 'Essencial', icon: 'badge-essential',
    description: 'Vocabulário fundamental para conversação fluida.',
  },
  native_expression: {
    rarity: 'native_expression', label: 'Expressão Nativa', icon: 'badge-native',
    description: 'Phrasal verbs, gírias e expressões do dia a dia nativo.',
  },
  power_word: {
    rarity: 'power_word', label: 'Power Word', icon: 'badge-power',
    description: 'Vocabulário avançado para refinamento e precisão.',
  },
};

type SessionState = {
  preparing: boolean;
  sessionId: string;
  nextSentenceId?: string;
};

export function decideNewWordsSessionView(session: SessionState, enteredSessionId: string | null): NewWordsSessionView {
  if (session.preparing) return 'preparing';
  const entered = enteredSessionId === session.sessionId;
  if (!session.nextSentenceId) return entered ? 'complete' : 'resume-complete';
  return entered ? 'practice' : 'resume';
}

export function buildNewWordsResultActions(wordIds: string[]) {
  const uniqueWordIds = [...new Set(wordIds.map((id) => id.trim()).filter(Boolean))];
  return {
    flashcards: { wordIds: uniqueWordIds },
    conversation: { huntWordIds: uniqueWordIds },
  };
}

export function revealProgress(words: readonly Pick<NewWordPreview, 'wordId'>[], revealedWordIds: ReadonlySet<string>) {
  const wordIds = new Set(words.map((word) => word.wordId));
  const revealed = [...revealedWordIds].filter((id) => wordIds.has(id)).length;
  return { revealed, total: wordIds.size, allRevealed: wordIds.size > 0 && revealed === wordIds.size };
}

export function classifyNewWordRarity(word: Pick<NewWordPreview, 'lemma' | 'partOfSpeech'>): NewWordRarityMeta {
  const lemma = word.lemma.trim().toLowerCase();
  const partOfSpeech = word.partOfSpeech.trim().toLowerCase();
  if (
    ['phrasal_verb', 'idiom', 'interjection', 'expression'].includes(partOfSpeech)
    || lemma.includes(' ')
    || lemma.includes('-')
  ) return RARITIES.native_expression;
  if (['adverb', 'conjunction', 'preposition'].includes(partOfSpeech) || lemma.length >= 9) return RARITIES.power_word;
  return RARITIES.essential;
}

export function splitSentenceAroundTarget(sentence: string, lemma: string) {
  const target = lemma.trim();
  if (!target) return null;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = sentence.match(new RegExp(`(^|\\s|[.,;:!?¿¡])${escaped}(?=$|\\s|[.,;:!?¿¡])`, 'iu'));
  if (!found || found.index === undefined) return null;
  const leading = found[1] ?? '';
  const matchStart = found.index + leading.length;
  const matchEnd = matchStart + found[0].length - leading.length;
  return {
    before: sentence.slice(0, matchStart),
    match: sentence.slice(matchStart, matchEnd),
    after: sentence.slice(matchEnd),
  };
}

export function buildPracticeDisclosure(input: {
  sentence: string;
  word: NewWordPreview | null;
  answer: string;
  judgment: NewWordsJudgment | null;
}) {
  const target = input.word ? splitSentenceAroundTarget(input.sentence, input.word.lemma) : null;
  return {
    target,
    targetHint: input.word ? `${input.word.lemma} · ${input.word.translation}` : '',
    reveal: input.judgment ? {
      answer: input.answer,
      correctedTranslation: input.judgment.correctedTranslation,
      verdict: input.judgment.verdict,
      newSenseTranslation: input.judgment.newSenseTranslation,
    } : null,
  };
}

export function buildNewWordsAttemptPayload(input: {
  sessionId: string;
  sentenceId: string;
  clientAttemptId: string;
  userTranslation: string;
  startedAt: number;
  now?: number;
  usedSpeech: boolean;
  audioReplayCount: number;
  audioFailed: boolean;
}) {
  return {
    sessionId: input.sessionId,
    sentenceId: input.sentenceId,
    clientAttemptId: input.clientAttemptId,
    userTranslation: input.userTranslation.trim().slice(0, NEW_WORDS_ANSWER_MAX_LENGTH),
    responseTimeMs: Math.max(0, Math.min(300_000, Math.round((input.now ?? Date.now()) - input.startedAt))),
    usedSpeech: input.usedSpeech,
    audioReplayCount: Math.max(0, Math.min(30, Math.round(input.audioReplayCount))),
    audioFailed: input.audioFailed,
  };
}

/** Only new sessions opt in; resumed sessions retain their persisted policy. */
export function buildNewWordsStartRequest(count: number) {
  return { count, vocabularyLearningPolicy: 'sense-curriculum-v1' as const };
}

export function buildNewSensePreview(word: NewWordPreview) {
  if (word.kind !== 'new_sense') return null;
  const explanation = word.explanation?.trim() ?? '';
  const knownMeaning = word.knownMeaning?.trim() ?? '';
  return explanation || knownMeaning ? { explanation, knownMeaning } : null;
}


export function newWordsResultTargetCounts(words: { kind?: 'new_word' | 'new_sense' }[]) {
  return { newWords: words.filter(word => word.kind === 'new_word').length,
    newSenses: words.filter(word => word.kind === 'new_sense').length,
    unspecified: words.filter(word => !word.kind).length };
}
