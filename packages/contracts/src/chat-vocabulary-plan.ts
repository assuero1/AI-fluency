import {
  extractVocabularyOccurrences,
  normalizeVocabularySpelling,
  vocabularyOccurrenceId,
  type VocabularyChatCorrection,
  type VocabularyChatMessage,
} from './vocabulary';

export type ChatVocabularyPlanInput = {
  messages: VocabularyChatMessage[];
  corrections?: VocabularyChatCorrection[];
  language: string;
  /** Exact registered spellings; do not expand lemmas or inflections here. */
  knownSpellings: readonly string[];
  inventoryVersion: string;
  /** Emit only the proposed spellings; no discovery or counts for other words. */
  selectedOnly?: boolean;
};

export type ChatVocabularyPlanOccurrence = {
  id: string;
  messageId: string;
  text: string;
  context: string;
  tokenStart?: number;
  /** Means only that available corrections did not flag this occurrence. */
  eligible: boolean;
};

export type ChatVocabularyPlanGroup = {
  normalized: string;
  text: string;
  observedCount: number;
  eligibleCount: number;
  incorrectCount: number;
  occurrences: ChatVocabularyPlanOccurrence[];
};

export type ChatVocabularyPlan = {
  language: string;
  inventoryVersion: string;
  /** CJK requires Segmenter; unsupported plans must not be used for saving. */
  segmentation: 'intl' | 'regex' | 'unsupported';
  known: ChatVocabularyPlanGroup[];
  unknown: ChatVocabularyPlanGroup[];
};

/** Pure preview: no meaning inference, network, timestamps or persistence. */
export function buildChatVocabularyPlan(input: ChatVocabularyPlanInput): ChatVocabularyPlan {
  const language = input.language.toLowerCase().split(/[-_]/)[0];
  const cjk = language === 'ja' || language === 'zh';
  const hasSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function';
  const plan: ChatVocabularyPlan = {
    language: input.language,
    inventoryVersion: input.inventoryVersion,
    segmentation: cjk ? (hasSegmenter ? 'intl' : 'unsupported') : 'regex',
    known: [],
    unknown: [],
  };
  if (plan.segmentation === 'unsupported') return plan;

  const selected = input.selectedOnly ? new Set(input.knownSpellings.map(normalizeVocabularySpelling).filter(Boolean)) : undefined;
  if (selected && !selected.size) return plan;
  const messages = input.messages.filter(message => message.fields.role === 'user');
  const corrections = [...new Map((input.corrections ?? []).map(correction => [
    JSON.stringify(correction.fields), correction,
  ])).values()];
  const observed = extractVocabularyOccurrences(messages, [], language, undefined, selected);
  // Extracting with corrections supplies eligibility, while the uncorrected
  // stream preserves mistakes and excludes AI replacements from observed uses.
  const eligibleIds = new Set(extractVocabularyOccurrences(messages, corrections, language, undefined, selected)
    .filter(occurrence => occurrence.wasCorrect)
    .map(vocabularyOccurrenceId));
  const known = new Set(input.knownSpellings.map(normalizeVocabularySpelling).filter(Boolean));
  const groups = new Map<string, ChatVocabularyPlanGroup>();
  for (const occurrence of observed) {
    const id = vocabularyOccurrenceId(occurrence);
    const eligible = eligibleIds.has(id);
    let group = groups.get(occurrence.normalized);
    if (!group) {
      group = { normalized: occurrence.normalized, text: occurrence.text,
        observedCount: 0, eligibleCount: 0, incorrectCount: 0, occurrences: [] };
      groups.set(occurrence.normalized, group);
      (known.has(occurrence.normalized) ? plan.known : plan.unknown).push(group);
    }
    group.observedCount += 1;
    if (eligible) group.eligibleCount += 1;
    else group.incorrectCount += 1;
    group.occurrences.push({ id, messageId: occurrence.messageId, text: occurrence.text,
      context: occurrence.context, tokenStart: occurrence.tokenStart, eligible });
  }
  return plan;
}
