import { buildChatVocabularyPlan, extractContextualVocabularyCandidates, type ConversationVocabularyInput, translateUi, type InterfaceLocale } from '@talkito/contracts';
export function conversationDurationMinutes(seconds: number) {
  return Math.max(1, Math.round(Number(seconds || 0) / 60));
}

export function summaryLearnerName(user: { Name?: string; name?: string }, locale: InterfaceLocale = 'pt-BR') {
  return user.Name?.trim() || user.name?.trim() || translateUi(locale, 'ml.summary.you');
}

export function summarySavedWordMeta(
  word: { id: string; fields: { translation?: string; total_uses?: number } },
  senses: { wordId: string; translation: string; totalUses: number }[],
  locale: InterfaceLocale = 'pt-BR',
) {
  const own = senses.filter((sense) => sense.wordId === word.id);
  if (!own.length) return word.fields.translation || (locale === 'pt-BR' ? `usada ${Number(word.fields.total_uses ?? 0)} vez(es)` : translateUi(locale, 'ml.summary.usedCount', { count: Number(word.fields.total_uses ?? 0) }));
  return own.map((sense) => `${sense.translation || translateUi(locale, 'ml.summary.noTranslation')} · ${translateUi(locale, 'ml.summary.usedTimes', { count: sense.totalUses })}`).join(' · ');
}

export function summaryPracticeWordIds(words: { id: string }[]) {
  return [...new Set(words.map((word) => word.id.trim()).filter(Boolean))].slice(0, 30);
}

export function buildSummaryPracticeActions(words: { id: string }[]) {
  const wordIds = summaryPracticeWordIds(words);
  return {
    flashcards: { wordIds },
  };
}

export function eligibleSummaryCandidateIds(
  candidates: { id: string; eligible: boolean; translation?: string; candidateIds: string[] }[],
  selectedGroupIds: string[],
) {
  const selected = new Set(selectedGroupIds);
  return [...new Set(candidates
    .filter((candidate) => isSummaryCandidateSelectable(candidate) && selected.has(candidate.id))
    .flatMap((candidate) => candidate.candidateIds)
    .map((id) => id.trim())
    .filter(Boolean))];
}

export function formatSummarySaveResult(result: {
  savedCount?: number;
  newWordCount?: number;
  updatedWordCount?: number;
  rejectedCount?: number;
}, locale: InterfaceLocale = 'pt-BR') {
  const saved = result.savedCount ?? 0;
  if (locale !== 'pt-BR') {
    if (saved === 0) return translateUi(locale, result.rejectedCount ? 'ml.summary.noCorrectSaved' : 'ml.summary.noChanges');
    return [
      result.newWordCount ? translateUi(locale, 'ml.summary.newCount', { count: result.newWordCount }) : '',
      result.updatedWordCount ? translateUi(locale, 'ml.summary.updatedCount', { count: result.updatedWordCount }) : '',
      translateUi(locale, 'ml.summary.savedUses', { count: saved }),
      result.rejectedCount ? translateUi(locale, 'ml.summary.ignoredUses', { count: result.rejectedCount }) : '',
    ].filter(Boolean).join(' · ');
  }
  if (saved === 0) {
    return result.rejectedCount
      ? 'Nenhum uso correto foi salvo; os usos corrigidos foram ignorados.'
      : 'Nenhuma alteração necessária.';
  }
  return [
    result.newWordCount ? `${result.newWordCount} ${result.newWordCount === 1 ? 'nova' : 'novas'}` : '',
    result.updatedWordCount ? `${result.updatedWordCount} ${result.updatedWordCount === 1 ? 'atualizada' : 'atualizadas'}` : '',
    `${saved} ${saved === 1 ? 'uso registrado' : 'usos registrados'}`,
    result.rejectedCount ? `${result.rejectedCount} ${result.rejectedCount === 1 ? 'uso corrigido ignorado' : 'usos corrigidos ignorados'}` : '',
  ].filter(Boolean).join(' · ');
}

export function summaryCollectionPresentation(input: { candidateCount: number; savedWordCount: number }) {
  return {
    candidates: input.candidateCount > 0 ? 'populated' as const : 'empty' as const,
    savedWords: input.savedWordCount > 0 ? 'populated' as const : 'empty' as const,
  };
}

// A background summary refresh may still be stale. Keep the confirmed response
// visible and prefer its translation, while retaining the persisted history.
export function mergeSummarySavedWords<T extends { id: string }>(confirmed: T[], history: T[]): T[] {
  return [...new Map([...confirmed, ...history.filter(word => !confirmed.some(saved => saved.id === word.id))].map(word => [word.id, word])).values()];
}


export function isSummaryCandidateSelectable(candidate: { eligible: boolean; translation?: string }) {
  return candidate.eligible && Boolean(candidate.translation?.trim());
}

export function summaryCandidateKindLabel(kind: 'new_word' | 'new_sense_of_existing', locale: InterfaceLocale = 'pt-BR') {
  return translateUi(locale, kind === 'new_word' ? 'ml.summary.newWord' : 'ml.summary.newUse');
}


/** Inventory is supplied by the authoritative conversation input, scoped by the query. */
export function summaryVocabularyRequest(input: ConversationVocabularyInput & { vocabularyPolicy?: string; inventoryVersion?: string }) {
  if (input.vocabularyPolicy !== 'word-count-new-only-v1') {
    return { newCandidateIds: extractContextualVocabularyCandidates(input.messages, input.corrections, input.language, input.nativeLanguageCode)
      .filter(candidate => candidate.source === 'user').map(candidate => candidate.id), includeNewSenses: true };
  }
  const plan = buildChatVocabularyPlan({ messages: input.messages, corrections: input.corrections,
    language: input.language, knownSpellings: input.words.map(word => word.lemma || word.displayText),
    inventoryVersion: input.inventoryVersion ?? 'authoritative-request' });
  // Unsupported segmentation remains a pending server decision; never claim an empty inventory result.
  return { newCandidateIds: plan.unknown.flatMap(group => group.occurrences.filter(occurrence => occurrence.eligible).map(occurrence => occurrence.id)),
    includeNewSenses: false, segmentation: plan.segmentation,
    knownCount: plan.known.length, unknownCount: plan.unknown.length };
}


export function summaryHistoryVocabularyRows(
  words: { id: string; fields: { display_text: string; lemma: string; translation: string } }[],
  senses: { wordId: string; translation: string }[],
  policy?: string,
) {
  return words.map(word => ({ id: word.id, displayText: word.fields.display_text || word.fields.lemma,
    translation: policy === 'word-count-new-only-v1' ? '' : [...new Set(senses.filter(sense => sense.wordId === word.id).map(sense => sense.translation).filter(Boolean))].join(' · ') || word.fields.translation }));
}

/** Cached confirmed data remains authoritative through background refetch errors. */
export function summaryVocabularyPresentation(input: {
  status: 'pending' | 'error' | 'success';
  data?: { vocabularyPolicy?: string; vocabularyModel?: string };
}) {
  if (!input.data) return { mode: 'pending', heading: 'ml.summary.wordsUsed', description: null, history: 'hidden' } as const;
  if (input.data.vocabularyPolicy === 'word-count-new-only-v1') {
    return { mode: 'hybrid', heading: 'ml.summary.hybridHeading', description: 'ml.summary.hybridDescription', history: 'practiced' } as const;
  }
  return { mode: 'legacy', heading: 'ml.summary.saveNewWords',
    description: input.data.vocabularyModel === 'surface-v1' ? 'ml.summary.surfaceDescription' : 'ml.summary.saveDescription', history: 'saved' } as const;
}
