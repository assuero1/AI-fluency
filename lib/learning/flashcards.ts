import { addContextualSenseAliases } from './flashcard-sense-aliases';
import { assertNewLanguageContentCapability } from './language-context';
import { projectSensesForNativeLanguage } from './sense-localizations';
import type { NativeLanguageCode } from '@talkito/contracts';
import { getLanguageRequest, resolveLanguageContext, sessionCreationFields, assertRequestSessionCompatibility, pedagogicalLanguageName, readSessionLanguageSnapshot } from './language-context';
import "server-only";
import { createHash } from "node:crypto";

import { createChatCompletion } from "@/lib/ai/client";
import { getTeableClient, TeableRecord } from "@/lib/supabase/client";
import { getEnv } from "@/lib/env";
import { LearningStateError } from "./access";
import { WordFields, WordSenseFields } from "./conversations";
import { getActiveLanguageProfile, getDailyNewCardsQuota, getSessionUser, type LanguageProfileFields } from "./profile";
import { resolveTimeZone } from "./tz";
import type { FlashcardPracticeResult } from "./flashcard-contracts";
import { computeDailyQueue, countNewCardsIntroducedToday, isNewWord, selectDifficultWords, summarizeDailyQueue } from "./daily-queue";
import { compareAnswerForCard } from "./flashcard-answer";
import { isRatingCorrect, rebuildFlashcardQueue, resolveDifficultyRating } from "./flashcard-queue";
import { calculateAdaptiveReview, previewSingleInterval, reviewToSenseFields, type ReviewAttempt, type ReviewFields } from "./spaced-repetition";
import { chooseCardTypes, countPlannedTypes, type CardTypeFlags } from "./flashcard-type-selection";
import { allowedFunctionWords, countLexicalWords, escapeRegExp, lexicalTokens, replaceTargetWithBlank, targetOccurrenceCount } from "./sentence-validation";
import { aggregateSenseReviewToWordFields, listSensesByWordIds, resolveDueSenses } from "./word-senses";
import { createTenantScopedOperationLock } from "./tenant-operation-lock";
import { selectVerifiedReviewSenses } from "./verified-review-senses";
import { assertVerifiedMeanings } from "./meaning-verification";
import {
  flashcardCriteria,
  flashcardQueueKinds,
  type Flashcard,
  type FlashcardAnswer,
  type FlashcardCriterion,
  type FlashcardDifficulty,
  type FlashcardQueueKind,
  type FlashcardType,
  type RecallRating
} from "./flashcard-contracts";

export { flashcardCriteria } from "./flashcard-contracts";
export type { Flashcard, FlashcardCriterion } from "./flashcard-contracts";
export { allowedFunctionWords, countLexicalWords, escapeRegExp, lexicalTokens, replaceTargetWithBlank, targetOccurrenceCount };

export type PracticeSessionFields = {
  native_language_code?: import('@talkito/contracts').NativeLanguageCode;
  target_language_code?: import('@talkito/contracts').TargetLanguageCode;
  content_contract_version?: 1 | 2;
  expected_language_settings_version?: number;
  Name?: string;
  user_id: string;
  language_profile_id: string;
  conversation_id: string;
  type: string;
  focus: string;
  status?: "preparing" | "active" | "completed" | "abandoned" | "failed";
  started_at?: string;
  ended_at?: string;
  duration_seconds?: number;
  criterion?: string;
  requested_word_count?: number;
  selected_word_count?: number;
  unique_card_count?: number;
  presentation_count?: number;
  correct_count?: number;
  incorrect_count?: number;
  score?: number;
  language_code?: string;
  configuration_json?: string;
  parent_session_id?: string;
  created_at: string;
  updated_at?: string;
};

export type FlashcardFields = {
  user_id: string;
  practice_session_id: string;
  target_word_id: string;
  target_sense_id?: string;
  supporting_word_ids: string;
  // "translation" é exclusivo da sessão de palavras novas (migration 0007);
  // o seletor de tipos dos flashcards tradicionais continua limitado a FlashcardType.
  card_type: Flashcard["type"] | "translation";
  prompt: string;
  expected_answer: string;
  accepted_answers: string;
  translation: string;
  explanation: string;
  sentence: string;
  audio_text: string;
  difficulty: number;
  initial_position: number;
  generation_source: "ai" | "deterministic" | "fallback";
  created_at: string;
};

export type FlashcardAttemptFields = {
  user_id: string;
  practice_session_id: string;
  flashcard_id: string;
  word_id: string;
  sense_id?: string;
  presentation_number: number;
  client_attempt_id: string;
  user_answer: string;
  normalized_answer: string;
  match_result: string;
  suggested_rating: RecallRating;
  final_rating: RecallRating;
  was_correct: boolean;
  response_time_ms: number;
  used_speech: boolean;
  audio_replay_count: number;
  used_slow_audio?: boolean;
  answered_after_audio_replay?: boolean;
  audio_failed?: boolean;
  review_applied?: boolean;
  resulting_review_state?: string;
  review_snapshot?: string;
  judgment_json?: string;
  undone_at?: string;
  created_at: string;
};

type StoredFlashcardResult = {
  score: number;
  correctCards: number;
  wrongCards: number;
  totalCards: number;
  reviewedWords: number;
  uniqueCardCount: number;
  presentationCount: number;
  firstAttemptCorrect: number;
  recoveredCards: number;
  firstAttemptAccuracy: number;
  eventualRecallAccuracy: number;
  productionAccuracy: number | null;
  comprehensionAccuracy: number | null;
  listeningAccuracy: number | null;
  averageResponseTimeMs: number;
  durationSeconds: number;
  difficultWords: number;
  slowWords: number;
};

type PracticeFocus = {
  criterion?: FlashcardCriterion;
  queueKind?: FlashcardQueueKind;
  wordIds: string[];
  cardCount?: number;
  deckSeed?: string;
  cards?: Flashcard[];
  newCardsIntroduced?: number;
  dailyQuota?: number;
  completed?: boolean;
  completionId?: string;
  result?: StoredFlashcardResult;
  effectsState?: "effects_pending" | "effects_completed";
  [key: string]: unknown;
};

const completionLocks = createTenantScopedOperationLock<StoredFlashcardResult>();
const attemptLocks = createTenantScopedOperationLock<PersistedAttempt>();

type PersistedAttempt = ReturnType<typeof attemptRecordToAnswer> & { id: string };

export function normalizeFlashcardCriterion(value: unknown): FlashcardCriterion {
  return flashcardCriteria.includes(value as FlashcardCriterion) ? value as FlashcardCriterion : "least_used";
}

export function normalizeFlashcardQueueKind(value: unknown): FlashcardQueueKind | null {
  return flashcardQueueKinds.includes(value as FlashcardQueueKind) ? value as FlashcardQueueKind : null;
}

export function isFlashcardActiveRecallEnabled() {
  return getEnv("FLASHCARD_ACTIVE_RECALL_ENABLED")?.toLowerCase() !== "false";
}

export function getCardTypeFlags(): CardTypeFlags {
  const enabled = (name: string) => getEnv(name)?.toLowerCase() !== "false";
  return {
    production: enabled("FLASHCARD_PRODUCTION_ENABLED"),
    cloze: enabled("FLASHCARD_CLOZE_ENABLED"),
    listening: enabled("FLASHCARD_LISTENING_ENABLED")
  };
}

export function normalizeFlashcardCount(value: unknown): number {
  return Math.max(2, Math.min(30, Math.round(Number(value) || 10)));
}

export function selectFlashcardWords<T extends TeableRecord<WordFields>>(words: T[], criterion: FlashcardCriterion, count: number, now = new Date()): T[] {
  const criterionSort = criterion === "least_used"
    ? (a: T, b: T) => Number(a.fields.total_uses ?? 0) - Number(b.fields.total_uses ?? 0) || Number(a.fields.familiarity_score ?? 0) - Number(b.fields.familiarity_score ?? 0)
    : (a: T, b: T) => dateValue(a.fields.last_used_at || a.fields.first_used_at) - dateValue(b.fields.last_used_at || b.fields.first_used_at);
  const due: T[] = [];
  const upcoming: T[] = [];
  for (const item of [...words].sort(criterionSort)) {
    // Words never scheduled (missing review_due_at) count as due, like new cards in an SRS deck.
    (dateValue(item.fields.review_due_at) <= now.getTime() ? due : upcoming).push(item);
  }
  upcoming.sort((a, b) => dateValue(a.fields.review_due_at) - dateValue(b.fields.review_due_at));
  return [...due, ...upcoming].slice(0, count);
}

export function validateFlashcardAnswers(cards: Flashcard[], answers: Array<{ cardId?: unknown; presentationNumber?: unknown; userAnswer?: unknown; rating?: unknown; forgot?: unknown; usedSpeech?: unknown; responseTimeMs?: unknown }>) {
  if (answers.length < cards.length || answers.length > cards.length * 3) {
    throw new LearningStateError("A sessão deve conter entre uma e três apresentações por card.", 422);
  }
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const presentationCounts = new Map<string, number>();
  const validated = answers.map((answer) => {
    const cardId = typeof answer.cardId === "string" ? answer.cardId : "";
    const card = cardsById.get(cardId);
    const presentationNumber = Number(answer.presentationNumber);
    const expectedPresentation = (presentationCounts.get(cardId) ?? 0) + 1;
    const rating = isRecallRating(answer.rating) ? answer.rating : null;
    if (!card || !rating || presentationNumber !== expectedPresentation || presentationNumber > 3) {
      throw new LearningStateError("As respostas não correspondem ao baralho desta sessão.", 422);
    }
    const forgot = answer.forgot === true;
    const userAnswer = typeof answer.userAnswer === "string" ? answer.userAnswer.trim().slice(0, 300) : "";
    if (!forgot && !userAnswer) throw new LearningStateError("Informe uma resposta ou marque que não lembra.", 422);
    const matchResult = forgot ? "incorrect" as const : compareAnswerForCard(card, userAnswer);
    const responseTimeMs = Math.max(0, Math.min(300_000, Math.round(Number(answer.responseTimeMs) || 0)));
    presentationCounts.set(cardId, presentationNumber);
    return { cardId, presentationNumber, userAnswer, matchResult, rating, forgot, usedSpeech: answer.usedSpeech === true, responseTimeMs, wordIds: [card.targetWordId, ...card.supportingWordIds] };
  });
  if (cards.some((card) => !presentationCounts.has(card.id))) throw new LearningStateError("Todos os cards originais precisam ser apresentados.", 422);
  return validated;
}

export async function createFlashcardPractice(input: { criterion?: unknown; count?: unknown; wordIds?: unknown; parentSessionId?: unknown; retrainMode?: unknown; queueKind?: unknown; vocabularyModel?: "surface-v1" }, sourceSnapshot?: ReturnType<typeof readSessionLanguageSnapshot>) {
  const operationStartedAt = Date.now();
  const aiUsage = { calls: 0, tokens: 0 };
  const stages: Record<string, number> = {};
  let stageStartedAt = operationStartedAt;
  const finishStage = (name: string) => { const now = Date.now(); stages[name] = now - stageStartedAt; stageStartedAt = now; };
  if (!isFlashcardActiveRecallEnabled()) throw new LearningStateError("O treino de recuperação ativa ainda não está habilitado para este ambiente.", 503);
  const criterion = normalizeFlashcardCriterion(input.criterion);
  const requestedCount = normalizeFlashcardCount(input.count);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Configure um idioma antes de iniciar o treino.", 409);
  const languageRequest = await getLanguageRequest();
  const currentContext = resolveLanguageContext(languageRequest, user.fields, profile.fields);
  const languageContext = sourceSnapshot ? { ...currentContext, nativeLanguageCode: sourceSnapshot.nativeLanguageCode, targetLanguageCode: sourceSnapshot.targetLanguageCode } : currentContext;
  assertNewLanguageContentCapability(languageContext, user.fields);
  finishStage("auth_profile_ms");
  const scopeFilters = [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ];
  const [allWords, sessions] = await Promise.all([
    client.listRecordsWhereAll<WordFields>("words", scopeFilters),
    client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters)
  ]);
  finishStage("vocabulary_sessions_ms");
  const active = sessions.find((session) => session.fields.type === "flashcards" && (session.fields.status === "active" || session.fields.status === "preparing"));
  if (active) await assertRequestSessionCompatibility(active.fields, profile.fields.language_code);
  if (active) throw new LearningStateError("Você já possui um treino ativo. Continue a sessão antes de iniciar outra.", 409);
  const scoped = allWords;
  const requestedWordIds = Array.isArray(input.wordIds) ? new Set(input.wordIds.filter((id): id is string => typeof id === "string")) : null;
  if (requestedWordIds && requestedWordIds.size > 30) throw new LearningStateError("O treino aceita no máximo 30 palavras.", 422);
  if (requestedWordIds && [...requestedWordIds].some((id) => !scoped.some((word) => word.id === id))) throw new LearningStateError("Uma ou mais palavras não pertencem ao perfil ativo.", 404);
  if (typeof input.parentSessionId === "string" && input.parentSessionId && !sessions.some((item) => item.id === input.parentSessionId && item.fields.type === "flashcards" && item.fields.status === "completed")) throw new LearningStateError("Sessão de origem do retreino não encontrada.", 404);
  const queueKind: FlashcardQueueKind = normalizeFlashcardQueueKind(input.queueKind)
    ?? (requestedWordIds?.size || input.criterion !== undefined || input.count !== undefined ? "custom" : "daily");
  const timeZone = resolveTimeZone(user.fields.timezone);
  let selected: typeof scoped;
  let newCardsIntroduced = 0;
  let dailyQuota: number | undefined;
  let replacementCandidates: typeof scoped = [];
  let availableNewSlots = 0;
  if (requestedWordIds?.size) {
    selected = scoped.filter((word) => requestedWordIds.has(word.id));
  } else if (queueKind === "daily") {
    dailyQuota = getDailyNewCardsQuota(user);
    const introducedToday = countNewCardsIntroducedToday(sessions, { userId: user.id, profileId: profile.id }, { timeZone });
    const queue = computeDailyQueue(scoped, {
      quota: dailyQuota,
      introducedToday,
      timeZone,
      seed: `${user.id}:${new Date().toISOString().slice(0, 10)}`
    });
    if (!queue.sessionWordIds.length) throw new LearningStateError("Fila de hoje vazia. Volte amanhã para novas palavras ou monte uma sessão custom.", 409);
    const wordsById = new Map(scoped.map((word) => [word.id, word]));
    selected = queue.sessionWordIds.map((id) => wordsById.get(id)!);
    newCardsIntroduced = selected.filter((word) => queue.newWordIds.includes(word.id)).length;
    availableNewSlots = Math.max(0, dailyQuota - introducedToday);
    const eligible = new Set([...queue.dueWordIds, ...scoped.filter(isNewWord).map(word => word.id)]);
    replacementCandidates = selectFlashcardWords(scoped.filter(word => eligible.has(word.id)), criterion, scoped.length);
  } else if (queueKind === "difficult") {
    selected = selectDifficultWords(scoped);
    replacementCandidates = selected;
    if (!selected.length) throw new LearningStateError("Nenhuma palavra difícil no momento. Continue a fila diária para encontrar novos desafios.", 409);
  } else {
    selected = selectFlashcardWords(scoped, criterion, requestedCount);
    replacementCandidates = selectFlashcardWords(scoped, criterion, scoped.length);
  }
  if (selected.length < 1) throw new LearningStateError("Salve pelo menos uma palavra antes de iniciar este treino.", 409);

  // Resolve the most-due sense per selected word. Words without senses (legacy,
  // not yet backfilled) get a synthetic sense from the word-level SRS cache and
  // keep today's behavior end-to-end: their cards carry no target_sense_id and
  // their reviews update the word directly.
  const desiredCount = selected.length;
  const triedIds = new Set(selected.map(word => word.id));
  const approve = async (words: typeof selected) => {
    const originals = await listSensesByWordIds(words.map(word => word.id));
    const projected = await projectSensesForNativeLanguage({ userId: user.id, profileId: profile.id, words, sensesByWord: originals, nativeLanguageCode: languageContext.nativeLanguageCode, tolerateUnavailable: true });
    return selectVerifiedReviewSenses(words, projected, profile.fields.language_code, languageContext.nativeLanguageCode);
  };
  const approved = await approve(selected);
  selected = approved.words;
  const sensesByWord = approved.sensesByWord;
  // Replace excluded words without consuming quota or recording a failed answer.
  for (let round = 0; !requestedWordIds?.size && selected.length < desiredCount && round < 3; round++) {
    const newSelected = selected.filter(isNewWord).length;
    const remaining = replacementCandidates.filter(word => !triedIds.has(word.id) && (queueKind !== "daily" || !isNewWord(word) || newSelected < availableNewSlots));
    const next = remaining.slice(0, Math.min(15, desiredCount - selected.length));
    if (!next.length) break;
    next.forEach(word => triedIds.add(word.id));
    const replacement = await approve(next);
    for (const word of replacement.words) {
      if (queueKind === "daily" && isNewWord(word) && selected.filter(isNewWord).length >= availableNewSlots) continue;
      selected.push(word);
      sensesByWord.set(word.id, replacement.sensesByWord.get(word.id)!);
    }
  }
  newCardsIntroduced = queueKind === "daily" ? selected.filter(isNewWord).length : 0;
  if (!selected.length) throw new LearningStateError("Estamos preparando suas palavras para revisão. Tente novamente em instantes.", 503);
  finishStage("senses_ms");
  const desiredTypes = chooseCardTypes(
    resolveDueSenses(selected, sensesByWord).map(({ word, sense }) => ({ id: word.id, fields: { review_state: sense.fields.review_state } })),
    {
      seed: `${user.id}:${profile.id}:${Date.now()}`,
      audioEnabled: true,
      flags: getCardTypeFlags()
    }
  );
  const plannedDistribution = countPlannedTypes(desiredTypes);
  const language = profile.fields.language_name || profile.fields.language_code;
  const level = profile.fields.level || "intermediário";
  const resolvedSenses = resolveDueSenses(selected, sensesByWord);
  const clozeTargets = resolvedSenses.filter((_, index) => desiredTypes[index] === "cloze");
  const cacheKeys = new Map(clozeTargets.map(({ word, sense }) => [word.id, flashcardClozeCacheKey(word, sense, language, level, languageContext.nativeLanguageCode)]));
  const cachedPhrases = new Map<string, GeneratedPhrase>();
  try {
    const cacheRows = await client.getFlashcardClozeCache(user.id, profile.id, [...cacheKeys.values()]);
    for (const row of cacheRows) {
      const target = clozeTargets.find(({ word }) => word.id === row.target_word_id);
      if (!target || cacheKeys.get(target.word.id) !== row.cache_key) continue;
      const valid = validateGeneratedPhrases([{
        text: row.sentence, translation: row.translation,
        word_ids: [target.word.id, ...(Array.isArray(row.supporting_word_ids) ? row.supporting_word_ids : [])]
      }], clozeTargets.map(({ word }) => word));
      const phrase = valid.phrases.get(target.word.id);
      if (phrase) cachedPhrases.set(target.word.id, phrase);
    }
  } catch (error) {
    console.warn("flashcard_cloze_cache_read_failed", { error_type: safeErrorType(error) });
  }
  const cacheMissWords = clozeTargets.map(({ word }) => word).filter((word) => !cachedPhrases.has(word.id));
  finishStage("cloze_cache_ms");

  const now = new Date().toISOString();
  const session = await client.createRecord<PracticeSessionFields>("practiceSessions", {
    ...sessionCreationFields(languageContext, sourceSnapshot?.contentContractVersion ?? (languageRequest.headers.get('X-Talkito-Learning-Contract') === '2' ? 2 : 1)),
    Name: `Flashcards · ${now.slice(0, 10)}`,
    user_id: user.id,
    language_profile_id: profile.id,
    conversation_id: "",
    type: "flashcards",
    focus: JSON.stringify({
      criterion,
      queueKind,
      wordIds: selected.map((word) => word.id),
      ...(queueKind === "daily" ? { newCardsIntroduced, dailyQuota } : {}),
      retrainMode: typeof input.retrainMode === "string" ? input.retrainMode : undefined
    }),
    status: "preparing",
    started_at: now,
    ended_at: "",
    duration_seconds: 0,
    criterion,
    requested_word_count: requestedCount,
    selected_word_count: selected.length,
    unique_card_count: 0,
    presentation_count: 0,
    correct_count: 0,
    incorrect_count: 0,
    score: 0,
    language_code: profile.fields.language_code,
    configuration_json: JSON.stringify({ distribution: plannedDistribution }),
    parent_session_id: typeof input.parentSessionId === "string" ? input.parentSessionId : "",
    created_at: now,
    updated_at: now
  });
  finishStage("session_insert_ms");
  const deckSeed = crypto.randomUUID();
  let deck: Awaited<ReturnType<typeof buildDeck>>;
  let cards: Flashcard[];
  try {
    await client.createEvent(user.id, "flashcard_generation_started", { session_id: session.id, word_count: selected.length });
    deck = await buildDeck(selected, language, level, deckSeed, desiredTypes, sensesByWord, aiUsage, cachedPhrases, languageContext.nativeLanguageCode, input.vocabularyModel);
    finishStage("deck_ms");
    const cardRecords = await client.createFlashcardRecords<FlashcardFields>(
      deck.cards.map((provisional, index) => flashcardToRecord(provisional, session.id, user.id, index, now))
    );
    finishStage("cards_insert_ms");
    if (cardRecords.length !== deck.cards.length) throw new Error("Flashcard batch insert returned an incomplete deck.");
    const recordsByPosition = new Map(cardRecords.map((record) => [record.fields.initial_position, record]));
    cards = deck.cards.map((provisional, index) => {
      const record = recordsByPosition.get(index);
      if (!record) throw new Error("Flashcard batch insert returned an invalid position.");
      return { ...provisional, id: record.id, sessionId: session.id };
    });
    await client.updateRecord<PracticeSessionFields>("practiceSessions", session.id, {
      status: "active",
      unique_card_count: cards.length,
      configuration_json: JSON.stringify({ distribution: deck.planned, deckSeed, adapted: deck.adapted }),
      updated_at: new Date().toISOString()
    });
    finishStage("activation_ms");
    await client.createEvent(user.id, "flashcard_generation_completed", { session_id: session.id, card_count: cards.length, duration_ms: Date.now() - operationStartedAt, stages, ai_calls: aiUsage.calls, ai_tokens: aiUsage.tokens, cloze_cache_hit: cachedPhrases.size, cloze_cache_miss: cacheMissWords.length, fallback_used: deck.adapted, rejection_reasons: deck.rejectionReasons, fallbacks_by_type: deck.fallbacksByType });
  } catch (error) {
    await client.updateRecord<PracticeSessionFields>("practiceSessions", session.id, { status: "failed", updated_at: new Date().toISOString() }).catch(() => undefined);
    await client.createEvent(user.id, "flashcard_generation_failed", { session_id: session.id, duration_ms: Date.now() - operationStartedAt, stages, ai_calls: aiUsage.calls, ai_tokens: aiUsage.tokens, error_type: safeErrorType(error) }).catch(() => undefined);
    throw error;
  }
  await client.createEvent(user.id, "flashcard_practice_started", { session_id: session.id, criterion, word_count: selected.length, card_count: cards.length });
  const cacheWarm = cacheMissWords.length ? async () => {
    try {
      const generated = await generatePhrases(cacheMissWords, language, level, undefined, languageContext.nativeLanguageCode);
      const rows = cacheMissWords.flatMap((word) => {
        const phrase = generated.phrases.get(word.id);
        const key = cacheKeys.get(word.id);
        const sense = resolvedSenses.find((item) => item.word.id === word.id)?.sense;
        return phrase && key ? [{
          user_id: user.id, language_profile_id: profile.id, native_language_code: languageContext.nativeLanguageCode, cache_key: key,
          target_word_id: word.id, target_sense_id: sense?.id || null,
          sentence: phrase.text, translation: phrase.translation,
          supporting_word_ids: phrase.supportingWordIds,
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
        }] : [];
      });
      await client.saveFlashcardClozeCache(rows);
      console.info("flashcard_cloze_cache_warmed", { session_id: session.id, requested: cacheMissWords.length, saved: rows.length, rejection_reasons: generated.rejectionReasons });
    } catch (error) {
      console.warn("flashcard_cloze_cache_warm_failed", { session_id: session.id, error_type: safeErrorType(error) });
    }
  } : null;
  return { ...readSessionLanguageSnapshot(session.fields, profile.fields.language_code), sessionId: session.id, cards, languageCode: profile.fields.language_code, languageName: profile.fields.language_name, selectedWordCount: selected.length, adapted: deck.adapted, cacheWarm };
}

export async function createFlashcardRetraining(sourceSessionId: string, mode: unknown, vocabularyModel?: "surface-v1") {
  // Retreinos reutilizam o deck misto por estágio; o modo filtra as palavras elegíveis.
  const retrainMode = mode === "wrong" || mode === "difficult" ? mode : null;
  if (!sourceSessionId.trim() || !retrainMode) throw new LearningStateError("Retreino inválido.", 422);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  const scopeFilters = [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ];
  const [sessions, words, cardRecords, attemptRecords] = await Promise.all([
    client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters),
    client.listRecordsWhereAll<WordFields>("words", scopeFilters),
    client.listRecordsWhere<FlashcardFields>("flashcards", "user_id", user.id),
    client.listRecordsWhere<FlashcardAttemptFields>("flashcardAttempts", "user_id", user.id)
  ]);
  const source = sessions.find((session) => session.id === sourceSessionId && session.fields.type === "flashcards" && session.fields.status === "completed");
  if (!source) throw new LearningStateError("Sessão concluída não encontrada.", 404);
  const sourceSnapshot = await assertRequestSessionCompatibility(source.fields, profile.fields.language_code);
  const cards = cardRecords.filter((record) => record.fields.practice_session_id === source.id).map(flashcardRecordToCard);
  const attemptsByCard = new Map<string, FlashcardAnswer[]>();
  for (const record of attemptRecords.filter((item) => item.fields.practice_session_id === source.id).sort(compareAttemptRecords)) {
    const answer = attemptRecordToAnswer(record);
    attemptsByCard.set(answer.cardId, [...(attemptsByCard.get(answer.cardId) ?? []), answer]);
  }
  const difficultWords = new Set(words.filter((word) => word.fields.review_state === "difficult").map((word) => word.id));
  const selectedCards = cards.filter((card) => {
    const attempts = attemptsByCard.get(card.id) ?? [];
    const final = attempts.at(-1);
    if (retrainMode === "wrong") return Boolean(final && !isRatingCorrect(final.rating));
    return difficultWords.has(card.targetWordId) || attempts.some((attempt) => attempt.rating === "forgot" || attempt.rating === "hard");
  });
  const wordIds = [...new Set(selectedCards.flatMap((card) => [card.targetWordId, ...card.supportingWordIds]))];
  if (!wordIds.length) throw new LearningStateError("Não há palavras elegíveis para este retreino.", 409);
  const training = await createFlashcardPractice({ criterion: source.fields.criterion, count: wordIds.length, wordIds, parentSessionId: source.id, retrainMode, vocabularyModel }, sourceSnapshot);
  await client.createEvent(user.id, "flashcard_retraining_started", { session_id: training.sessionId, parent_session_id: source.id, mode: retrainMode, word_count: wordIds.length });
  return training;
}

export async function getActiveFlashcardPractice() {
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) return null;
  const sessions = await client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ]);
  const session = sessions
    .filter((item) => item.fields.type === "flashcards" && item.fields.status === "active")
    .sort((a, b) => dateValue(b.fields.started_at || b.fields.created_at) - dateValue(a.fields.started_at || a.fields.created_at))[0];
  if (!session) return null;
  const snapshot = await assertRequestSessionCompatibility(session.fields, profile.fields.language_code);
  const [cardRecords, attemptRecords] = await Promise.all([
    client.listRecordsWhere<FlashcardFields>("flashcards", "user_id", user.id),
    client.listRecordsWhere<FlashcardAttemptFields>("flashcardAttempts", "user_id", user.id)
  ]);
  const cards = cardRecords.filter((record) => record.fields.practice_session_id === session.id).sort((a, b) => a.fields.initial_position - b.fields.initial_position).map(flashcardRecordToCard);
  const attempts = attemptRecords.filter((record) => record.fields.practice_session_id === session.id && !record.fields.undone_at).sort(compareAttemptRecords).map((record) => ({ id: record.id, ...attemptRecordToAnswer(record) }));
  if (!cards.length) throw new LearningStateError("A sessão ativa não possui cards persistidos.", 409);
  await assertReviewCardMeanings(cards, session.fields.language_code || profile.fields.language_code, snapshot.nativeLanguageCode);
  const rebuilt = rebuildFlashcardQueue(cards, attempts);
  await client.createEvent(user.id, "flashcard_practice_resumed", { session_id: session.id, persisted_attempt_count: attempts.length });
  return {
    ...snapshot,
    sessionId: session.id,
    cards,
    attempts,
    queue: rebuilt.queue,
    currentItem: rebuilt.currentItem,
    languageCode: session.fields.language_code || profile.fields.language_code,
    languageName: profile.fields.language_name,
    adapted: parseJson(session.fields.configuration_json).adapted === true,
    effectsState: parseFocus(session.fields.focus).effectsState,
    startedAt: session.fields.started_at || session.fields.created_at
  };
}

export async function getDailyQueueSummary() {
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) return null;
  const scopeFilters = [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ];
  const [allWords, sessions] = await Promise.all([
    client.listRecordsWhereAll<WordFields>("words", scopeFilters),
    client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters)
  ]);
  const scoped = allWords;
  return summarizeDailyQueue(scoped, sessions, { userId: user.id, profileId: profile.id }, {
    quota: getDailyNewCardsQuota(user),
    timeZone: resolveTimeZone(user.fields.timezone)
  });
}

export async function abandonFlashcardPractice(sessionId: string) {
  if (!sessionId.trim()) throw new LearningStateError("Informe a sessão de treino.", 422);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  await assertOwnedFlashcardSnapshot(sessionId, user.id, profile);
  const operationId = `abandon-${crypto.randomUUID()}`;
  const claim = await client.claimFlashcardSessionOperation({ sessionId, profileId: profile.id, operationId, kind: "abandon" });
  if (claim.status === "busy") throw new LearningStateError("Outra alteração desta sessão ainda está em andamento.", 409);
  if (claim.status !== "claimed") throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
  try {
    return await abandonFlashcardPracticeUnlocked(sessionId);
  } finally {
    await client.releaseFlashcardSessionOperation({ sessionId, profileId: profile.id, operationId }).catch(() => undefined);
  }
}

async function abandonFlashcardPracticeUnlocked(sessionId: string) {
  if (!sessionId.trim()) throw new LearningStateError("Informe a sessão de treino.", 422);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  const sessions = await client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ]);
  const session = sessions.find((item) => item.id === sessionId && item.fields.type === "flashcards" && (item.fields.status === "active" || item.fields.status === "preparing"));
  if (!session) throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
  const endedAt = new Date();
  await client.updateRecord<PracticeSessionFields>("practiceSessions", session.id, {
    status: "abandoned",
    ended_at: endedAt.toISOString(),
    duration_seconds: Math.max(0, Math.round((endedAt.getTime() - dateValue(session.fields.started_at || session.fields.created_at)) / 1000)),
    updated_at: endedAt.toISOString()
  });
  await client.createEvent(user.id, "flashcard_practice_abandoned", { session_id: session.id });
  return { sessionId: session.id, status: "abandoned" as const };
}

export async function persistFlashcardAttempt(input: { sessionId?: unknown; clientAttemptId?: unknown; cardId?: unknown; presentationNumber?: unknown; userAnswer?: unknown; rating?: unknown; remembered?: unknown; difficulty?: unknown; forgot?: unknown; usedSpeech?: unknown; responseTimeMs?: unknown; audioReplayCount?: unknown; usedSlowAudio?: unknown; audioFailed?: unknown }) {
  const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
  const clientAttemptId = typeof input.clientAttemptId === "string" ? input.clientAttemptId : "";
  if (!sessionId || !isClientOperationId(clientAttemptId)) throw new LearningStateError("Identificador da tentativa inválido.", 422);
  const authenticatedUser = await getSessionUser();
  const authenticatedProfile = await getActiveLanguageProfile(authenticatedUser);
  if (!authenticatedProfile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  const snapshot = await assertOwnedFlashcardSnapshot(sessionId, authenticatedUser.id, authenticatedProfile);
  const cards = await getTeableClient().listRecordsWhere<FlashcardFields>("flashcards", "user_id", authenticatedUser.id);
  const card = cards.find(record => record.id === input.cardId && record.fields.practice_session_id === sessionId);
  if (!card) throw new LearningStateError("Card não encontrado nesta sessão.", 404);
  await assertReviewCardMeanings([flashcardRecordToCard(card)], authenticatedProfile.fields.language_code, snapshot.nativeLanguageCode);
  const lockKey = `${authenticatedUser.id}:${authenticatedProfile.id}:${sessionId}:attempt:${clientAttemptId}`;
  return attemptLocks.run(lockKey, async () => {
    const client = getTeableClient();
    const claim = await client.claimFlashcardSessionOperation({ sessionId, profileId: authenticatedProfile.id, operationId: clientAttemptId, kind: "attempt" });
    if (claim.status === "busy") throw new LearningStateError("Outra alteração desta sessão ainda está em andamento.", 409);
    if (claim.status !== "claimed") throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
    try {
      return await persistFlashcardAttemptUnlocked(sessionId, clientAttemptId, input);
    } finally {
      await client.releaseFlashcardSessionOperation({ sessionId, profileId: authenticatedProfile.id, operationId: clientAttemptId }).catch(() => undefined);
    }
  });
}

async function persistFlashcardAttemptUnlocked(sessionId: string, clientAttemptId: string, input: { cardId?: unknown; presentationNumber?: unknown; userAnswer?: unknown; rating?: unknown; remembered?: unknown; difficulty?: unknown; forgot?: unknown; usedSpeech?: unknown; responseTimeMs?: unknown; audioReplayCount?: unknown; usedSlowAudio?: unknown; audioFailed?: unknown }) {
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  const cardId = typeof input.cardId === "string" ? input.cardId : "";
  const presentationNumber = Number(input.presentationNumber);
  if (typeof input.userAnswer === "string" && input.userAnswer.length > 300) throw new LearningStateError("A resposta deve ter no máximo 300 caracteres.", 422);
  const userAnswer = typeof input.userAnswer === "string" ? input.userAnswer.trim() : "";
  if (input.forgot !== true && !userAnswer) throw new LearningStateError("Informe uma resposta ou marque que não lembra.", 422);
  const responseTimeMs = Math.max(0, Math.min(300_000, Math.round(Number(input.responseTimeMs) || 0)));
  const recorded = await client.recordFlashcardAttemptDurably<FlashcardAttemptFields>({
    sessionId,
    profileId: profile.id,
    clientAttemptId,
    cardId,
    presentationNumber,
    userAnswer,
    rating: isRecallRating(input.rating) ? input.rating : undefined,
    difficulty: isFlashcardDifficulty(input.difficulty) ? input.difficulty : undefined,
    remembered: typeof input.remembered === "boolean" ? input.remembered : undefined,
    forgot: input.forgot === true,
    usedSpeech: input.usedSpeech === true,
    responseTimeMs,
    audioReplayCount: Math.max(0, Math.min(30, Math.round(Number(input.audioReplayCount) || 0))),
    usedSlowAudio: input.usedSlowAudio === true,
    audioFailed: input.audioFailed === true,
  });
  if (recorded.status === "not_found") throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
  if (recorded.status === "busy") throw new LearningStateError("Outra alteração desta sessão ainda está em andamento.", 409);
  if (recorded.status === "queue_conflict") throw new LearningStateError("A tentativa não corresponde ao próximo item da fila.", 409);
  if (recorded.status !== "recorded" || !recorded.attempt) throw new LearningStateError("Tentativa inválida.", 422);
  return { id: recorded.attempt.id, ...attemptRecordToAnswer(recorded.attempt) };
}

// Applies the review to the card's target sense, then re-aggregates the word-level
// SRS cache from the fresh senses (compat reads keep working). The double write is
// not transactional: if the re-aggregation fails the word cache stays
// stale until the next review — accepted, so we warn-log instead of failing.
export async function applyReviewToSense(
  client: ReturnType<typeof getTeableClient>,
  word: TeableRecord<WordFields>,
  sense: TeableRecord<WordSenseFields>,
  attempts: ReviewAttempt[],
  now: Date,
  timeZone: string
) {
  const review = calculateAdaptiveReview(sense.fields, attempts, now, timeZone, sense.id);
  await client.updateRecord<WordSenseFields>("wordSenses", sense.id, reviewToSenseFields(review));
  try {
    const refreshedSenses = (await listSensesByWordIds([word.id])).get(word.id) ?? [];
    if (refreshedSenses.length) {
      await client.updateRecord<WordFields>("words", word.id, aggregateSenseReviewToWordFields(refreshedSenses));
    }
  } catch (error) {
    console.warn(`flashcard review: word re-aggregation failed for word ${word.id}`, error);
  }
  return review;
}

export async function previewFlashcardAttemptIntervals(input: { sessionId?: unknown; cardId?: unknown; presentationNumber?: unknown; userAnswer?: unknown; forgot?: unknown; responseTimeMs?: unknown }) {
  const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
  if (!sessionId) throw new LearningStateError("Informe a sessão de treino.", 422);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  const scopeFilters = [
    { field: "user_id", value: user.id },
    { field: "language_profile_id", value: profile.id }
  ];
  const [sessions, cardRecords, attemptRecords, words] = await Promise.all([
    client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters),
    client.listRecordsWhere<FlashcardFields>("flashcards", "user_id", user.id),
    client.listRecordsWhere<FlashcardAttemptFields>("flashcardAttempts", "user_id", user.id),
    client.listRecordsWhereAll<WordFields>("words", scopeFilters)
  ]);
  const session = sessions.find((item) => item.id === sessionId && item.fields.type === "flashcards" && item.fields.status === "active");
  if (!session) throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
  await assertRequestSessionCompatibility(session.fields, profile.fields.language_code);
  const cards = cardRecords.filter((record) => record.fields.practice_session_id === sessionId).sort((a, b) => a.fields.initial_position - b.fields.initial_position).map(flashcardRecordToCard);
  const priorAttempts = attemptRecords.filter((record) => record.fields.practice_session_id === sessionId && !record.fields.undone_at).sort(compareAttemptRecords).map(attemptRecordToAnswer);
  const current = rebuildFlashcardQueue(cards, priorAttempts).currentItem;
  const cardId = typeof input.cardId === "string" ? input.cardId : "";
  const presentationNumber = Number(input.presentationNumber);
  if (!current || current.cardId !== cardId || current.presentationNumber !== presentationNumber) {
    throw new LearningStateError("A tentativa não corresponde ao próximo item da fila.", 409);
  }
  const card = cards.find((candidate) => candidate.id === cardId)!;
  const forgot = input.forgot === true;
  const userAnswer = typeof input.userAnswer === "string" ? input.userAnswer.trim().slice(0, 300) : "";
  if (!forgot && !userAnswer) throw new LearningStateError("Informe uma resposta ou marque que não lembra.", 422);
  const match = forgot ? "incorrect" as const : compareAnswerForCard(card, userAnswer);
  const responseTimeMs = Math.max(0, Math.min(300_000, Math.round(Number(input.responseTimeMs) || 0)));
  const word = words.find((item) => item.id === card.targetWordId);
  if (!word) throw new LearningStateError("Palavra do card não encontrada.", 404);
  // Sense-frozen cards project the hints from the sense's own schedule, matching
  // what the review will actually write; legacy cards keep the word-level cache.
  let schedule: { id: string; fields: ReviewFields } = word;
  if (card.targetSenseId) {
    const senses = (await listSensesByWordIds([word.id])).get(word.id) ?? [];
    const sense = senses.find((item) => item.id === card.targetSenseId);
    if (sense) schedule = sense;
  }
  const now = new Date();
  const timeZone = resolveTimeZone(user.fields.timezone);
  const easyRating = resolveDifficultyRating({ difficulty: "easy", match, forgot, responseTimeMs, cardType: card.type });
  return {
    match,
    forgotDays: previewSingleInterval(schedule.fields, { rating: "forgot", responseTimeMs, cardType: card.type }, now, timeZone, schedule.id),
    hardDays: previewSingleInterval(schedule.fields, { rating: "hard", responseTimeMs, cardType: card.type }, now, timeZone, schedule.id),
    easyDays: previewSingleInterval(schedule.fields, { rating: easyRating, responseTimeMs, cardType: card.type }, now, timeZone, schedule.id)
  };
}

export async function undoFlashcardAttempt(sessionId: string) {
  if (!sessionId.trim()) throw new LearningStateError("Informe a sessão de treino.", 422);
  const client = getTeableClient();
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  if (!profile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  await assertOwnedFlashcardSnapshot(sessionId, user.id, profile);
  const operationId = `undo-${crypto.randomUUID()}`;
  const claim = await client.claimFlashcardSessionOperation({ sessionId, profileId: profile.id, operationId, kind: "undo" });
  if (claim.status === "busy") throw new LearningStateError("Outra alteração desta sessão ainda está em andamento.", 409);
  if (claim.status !== "claimed") throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
  try {
    const undone = await client.undoFlashcardAttemptDurably({ sessionId, profileId: profile.id, operationId });
    if (undone.status === "nothing_to_undo") throw new LearningStateError("Não há avaliação para desfazer.", 409);
    if (undone.status === "busy") throw new LearningStateError("Outra alteração desta sessão ainda está em andamento.", 409);
    if (undone.status !== "undone" || !undone.cardId || !undone.presentationNumber) throw new LearningStateError("Sessão ativa de treino não encontrada.", 404);
    return { cardId: undone.cardId, presentationNumber: undone.presentationNumber };
  } finally {
    await client.releaseFlashcardSessionOperation({ sessionId, profileId: profile.id, operationId }).catch(() => undefined);
  }
}

export async function completeFlashcardPractice(sessionId: string, clientCompletionId: string, answers: Array<{ cardId?: unknown; presentationNumber?: unknown; userAnswer?: unknown; rating?: unknown; forgot?: unknown; usedSpeech?: unknown; responseTimeMs?: unknown }>) {
  if (!sessionId.trim()) throw new LearningStateError("Informe a sessão de treino.", 422);
  if (!isClientOperationId(clientCompletionId)) throw new LearningStateError("Identificador de conclusão inválido.", 422);
  const authenticatedUser = await getSessionUser();
  const authenticatedProfile = await getActiveLanguageProfile(authenticatedUser);
  if (!authenticatedProfile) throw new LearningStateError("Perfil de idioma não encontrado.", 409);
  await assertOwnedFlashcardSnapshot(sessionId, authenticatedUser.id, authenticatedProfile);
  const lockKey = `${authenticatedUser.id}:${authenticatedProfile.id}:${sessionId}:complete:${clientCompletionId}`;
  void answers; // Payload legado continua aceito; a RPC usa apenas tentativas persistidas.
  return completionLocks.run(lockKey, () => completeFlashcardPracticeUnlocked(sessionId, clientCompletionId, authenticatedProfile.id));
}

async function completeFlashcardPracticeUnlocked(sessionId: string, clientCompletionId: string, profileId: string) {
  const startedAt = Date.now();
  const completed = await getTeableClient().completeFlashcardPracticeDurably<FlashcardPracticeResult>({
    sessionId,
    profileId,
    clientCompletionId,
  });
  console.info("learning_completion", {
    type: "flashcards", session_id: sessionId, duration_ms: Date.now() - startedAt,
    status: completed.status,
  });
  if (completed.status === "conflict") throw new LearningStateError("Este treino já foi contabilizado.", 409);
  if (completed.status === "not_found") throw new LearningStateError("Sessão de treino não encontrada.", 404);
  if (completed.status === "queue_incomplete") throw new LearningStateError("Ainda existem cards pendentes nesta sessão.", 409);
  if (completed.status === "busy") throw new LearningStateError("Outra alteração deste treino ainda está em andamento.", 409);
  if (completed.status !== "effects_completed") throw new LearningStateError("A conclusão ainda está sendo reconciliada.", 503);
  return completed.result;
}

export async function buildDeck(words: TeableRecord<WordFields>[], language: string, level: string, seed: string, desiredTypes: FlashcardType[], sensesByWord?: Map<string, TeableRecord<WordSenseFields>[]>, aiUsage?: { calls: number; tokens: number }, cachedPhrases?: Map<string, GeneratedPhrase>, nativeLanguageCode: NativeLanguageCode = 'pt-BR', vocabularyModel?: 'surface-v1') {
  const planned = countPlannedTypes(desiredTypes);
  const phraseWords = words.filter((_, index) => desiredTypes[index] === "cloze");
  const generation = cachedPhrases
    ? { phrases: cachedPhrases, rejectionReasons: {} as Record<string, number> }
    : await generatePhrases(phraseWords, language, level, aiUsage, nativeLanguageCode);
  const resolved = resolveDueSenses(words, sensesByWord ?? new Map());
  const cards = resolved.map(({ word, sense }, index) => buildActiveRecallCard(word, sense, desiredTypes[index] ?? "target_to_native", generation.phrases.get(word.id), index, sensesByWord?.get(word.id) ?? [], nativeLanguageCode, vocabularyModel));
  if (vocabularyModel === 'surface-v1') await addContextualSenseAliases(cards, language, nativeLanguageCode);
  const fallbacksByType: Record<string, number> = {};
  for (const card of cards) {
    if (card.generationSource === "fallback") fallbacksByType[card.type] = (fallbacksByType[card.type] ?? 0) + 1;
  }
  return { cards: seededShuffle(cards, seed), planned, adapted: cards.some((card) => card.generationSource === "fallback"), rejectionReasons: generation.rejectionReasons, fallbacksByType };
}

type GeneratedPhrase = { text: string; translation: string; supportingWordIds: string[] };
type GeneratedPhraseInput = { text?: unknown; translation?: unknown; word_ids?: unknown };

export function flashcardClozeCacheKey(word: TeableRecord<WordFields>, sense: TeableRecord<WordSenseFields>, language: string, level: string, nativeLanguageCode: NativeLanguageCode = 'pt-BR') {
  return createHash("sha256").update(JSON.stringify([
    2, nativeLanguageCode, sense.fields.translation_locale ?? 'pt-BR', word.id, sense.id || "legacy", language, level,
    targetText(word), sense.fields.translation?.trim() || ""
  ])).digest("hex");
}

export function validateGeneratedPhrases(items: GeneratedPhraseInput[], words: TeableRecord<WordFields>[]) {
  const generatedByWord = new Map<string, GeneratedPhrase>();
  const rejectionReasons: Record<string, number> = {};
  const reject = (reason: string) => { rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1; };
  const knownIds = new Set(words.map((word) => word.id));
  const vocabularyTokens = new Set(words.flatMap((word) => [word.fields.display_text, word.fields.lemma].filter(Boolean).flatMap((value) => lexicalTokens(value))));
  const seenSentences = new Set<string>();
  for (const item of items) {
    if (typeof item.text !== "string" || typeof item.translation !== "string" || !item.translation.trim()) { reject("invalid_shape"); continue; }
    const text = item.text.trim();
    if (countLexicalWords(text) > 5) { reject("too_many_words"); continue; }
    if (/```|https?:\/\/|\b(?:json|id|translation|word_ids)\b/iu.test(text)) { reject("technical_tokens"); continue; }
    const unknownLexicalWords = lexicalTokens(text).filter((token) => !vocabularyTokens.has(token) && !allowedFunctionWords.has(token));
    if (new Set(unknownLexicalWords).size > 1) { reject("unknown_words"); continue; }
    const normalizedSentence = text.toLocaleLowerCase();
    if (seenSentences.has(normalizedSentence)) { reject("duplicate"); continue; }
    const ids = Array.isArray(item.word_ids) ? item.word_ids.filter((id): id is string => typeof id === "string" && knownIds.has(id)) : [];
    if (!ids.length || ids.length > 2) { reject("bad_word_ids"); continue; }
    const target = words.find((candidate) => candidate.id === ids[0]);
    if (!target || targetOccurrenceCount(text, targetText(target)) !== 1) { reject("target_occurrences"); continue; }
    if (generatedByWord.has(target.id)) { reject("already_has_phrase"); continue; }
    generatedByWord.set(target.id, { text, translation: item.translation.trim(), supportingWordIds: ids.filter((id) => id !== target.id) });
    seenSentences.add(normalizedSentence);
  }
  return { phrases: generatedByWord, rejectionReasons };
}

async function generatePhrases(words: TeableRecord<WordFields>[], language: string, level: string, usage?: { calls: number; tokens: number }, nativeLanguageCode: NativeLanguageCode = 'pt-BR'): Promise<{ phrases: Map<string, GeneratedPhrase>; rejectionReasons: Record<string, number> }> {
  if (!words.length) return { phrases: new Map(), rejectionReasons: {} };
  const vocabulary = words.map((word) => ({ id: word.id, word: word.fields.display_text || word.fields.lemma, translation: word.fields.translation }));
  const request = () => withTimeout(createChatCompletion([
    { role: "system", content: `Crie flashcards de frases naturais no idioma alvo e adequadas ao nível informado. Cada frase deve ter no máximo 5 palavras, usar a palavra-alvo exatamente como fornecida, uma única vez, sem flexionar ou conjugar, e resposta não ambígua. Use somente palavras muito comuns do idioma; permita no máximo uma palavra lexical nova e use artigos, preposições, pronomes ou auxiliares extras quando indispensável. Em word_ids, coloque primeiro o ID da palavra-alvo e opcionalmente um único ID de apoio. Responda somente JSON válido no formato {\"phrases\":[{\"text\":\"...\",\"translation\":\"...\",\"word_ids\":[\"target-id\",\"optional-support-id\"]}]} e escreva translation em ${pedagogicalLanguageName(nativeLanguageCode)}.` },
    { role: "user", content: `Idioma: ${language}\nNível: ${level}\nCrie ${words.length} frases. Cada frase deve usar uma palavra principal diferente desta lista: ${JSON.stringify(vocabulary)}\nVocabulário disponível: ${JSON.stringify(vocabulary)}` }
  ], { temperature: 0.45, maxTokens: 1200, operation: "flashcards.phrases", timeoutMs: 5_000, disableThinking: true }), 5_000);
  let rejectionReasons: Record<string, number> = {};
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 600));
    try {
      if (usage) usage.calls += 1;
      const ai = await request();
      if (usage) usage.tokens += ai.tokensUsed ?? 0;
      const match = ai.content.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(match?.[0] ?? "{}") as { phrases?: GeneratedPhraseInput[] };
      const validated = validateGeneratedPhrases(parsed.phrases ?? [], words);
      rejectionReasons = validated.rejectionReasons;
      if (validated.phrases.size > 0) return validated;
    } catch (error) {
      rejectionReasons = { [`generation_${safeErrorType(error)}`]: 1 };
      // A slow provider must not hold the whole session open for another attempt.
      if (error instanceof Error && (error.message === "Flashcard generation timed out." || error.name === "TimeoutError" || error.name === "AbortError")) break;
    }
  }
  return { phrases: new Map(), rejectionReasons };
}

function buildActiveRecallCard(word: TeableRecord<WordFields>, sense: TeableRecord<WordSenseFields>, desiredType: "target_to_native" | "native_to_target" | "cloze" | "listening", phrase: GeneratedPhrase | undefined, index: number, wordSenses: TeableRecord<WordSenseFields>[] = [], nativeLanguageCode: NativeLanguageCode = 'pt-BR', vocabularyModel?: 'surface-v1'): Flashcard {
  const target = targetText(word);
  // The card exercises one sense: prompts/answers come from the SENSE translation.
  // On comprehension/listening cards the OTHER senses of the same word count as
  // accepted synonyms; production cards keep lemma/display_text as alternatives.
  const translation = sense.fields.translation?.trim() || "";
  let type = desiredType;
  const contextual = vocabularyModel === 'surface-v1';
  const senseContext = contextual ? sense.fields.example_sentence?.trim() : undefined;
  // A bare homograph cannot identify a requested meaning. Prefer a production
  // prompt when a stored context is unavailable; do not guess between senses.
  if (contextual && wordSenses.length > 1 && (type === 'target_to_native' || type === 'listening')) {
    type = senseContext ? 'target_to_native' : 'native_to_target';
  }
  if (type === "native_to_target" && !translation) type = phrase ? "cloze" : "target_to_native";
  if (type === "cloze" && !phrase) type = translation ? "native_to_target" : "target_to_native";
  const prompt = type === "listening" ? "" : type === "native_to_target" ? translation : type === "cloze" && phrase ? replaceTargetWithBlank(phrase.text, target) : target;
  const expectedAnswer = type === "target_to_native" || type === "listening" ? translation || target : target;
  const acceptedAnswers = type === "target_to_native" || type === "listening"
    ? (contextual ? [] : wordSenses)
      .map((item) => item.fields.translation?.trim() ?? "")
      .filter((value, position, values) => Boolean(value) && value !== translation && value !== expectedAnswer && values.indexOf(value) === position)
    : [word.fields.lemma, word.fields.display_text].filter((value, position, values): value is string => Boolean(value) && value !== expectedAnswer && values.indexOf(value) === position);
  // Multi-sense words mark the card with the exercised sense position (1-based,
  // by sense_order); synthetic legacy senses (empty id) stay unmarked.
  const orderedSenses = [...wordSenses].sort((left, right) => Number(left.fields.sense_order ?? 1) - Number(right.fields.sense_order ?? 1));
  const senseIndex = sense.id ? orderedSenses.findIndex((item) => item.id === sense.id) : -1;
  const sensePosition = sense.id && orderedSenses.length > 1 && senseIndex >= 0 ? { senseOrder: senseIndex + 1, senseCount: orderedSenses.length } : {};
  return {
    id: `recall-${word.id}-${index}`,
    sessionId: "",
    type,
    targetWordId: word.id,
    // Synthetic legacy senses have an empty id: the card stays on the legacy path.
    targetSenseId: sense.id || undefined,
    ...sensePosition,
    supportingWordIds: phrase?.supportingWordIds ?? [],
    prompt,
    expectedAnswer,
    acceptedAnswers,
    ...(contextual && wordSenses.length > 1 ? { explanation: ({
      'pt-BR': `Significado pedido: ${translation}. Outros significados desta grafia: `,
      es: `Significado solicitado: ${translation}. Otros significados de esta palabra: `,
      en: `Requested meaning: ${translation}. Other meanings of this spelling: `,
    }[nativeLanguageCode]) + wordSenses.filter(item => item.id !== sense.id).map(item => item.fields.translation).filter(Boolean).join('; ') } : {}),
    translation: translation || phrase?.translation || ({ 'pt-BR': 'Tradução ainda não cadastrada', es: 'Traducción aún no disponible', en: 'Translation not available yet' }[nativeLanguageCode]),
    sentence: type === 'target_to_native' && senseContext ? senseContext : phrase?.text,
    audioText: type === "listening" ? target : undefined,
    difficulty: type === "cloze" || type === "native_to_target" ? 2 : type === "listening" ? 3 : 1,
    generationSource: type === "cloze" ? "ai" : desiredType !== type ? "fallback" : "deterministic"
  };
}

function parseFocus(value: string): PracticeFocus { try { const parsed = JSON.parse(value) as PracticeFocus; return { ...parsed, wordIds: Array.isArray(parsed.wordIds) ? parsed.wordIds.filter((id): id is string => typeof id === "string") : [], cards: Array.isArray(parsed.cards) ? parsed.cards.filter(isStoredFlashcard) : undefined }; } catch { return { wordIds: [] }; } }
function dateValue(value: string | undefined) { const time = value ? new Date(value).getTime() : 0; return Number.isNaN(time) ? 0 : time; }
export function seededShuffle<T>(items: T[], seed: string) { const next = [...items]; let state = hashSeed(seed); for (let index = next.length - 1; index > 0; index -= 1) { state = (state * 1664525 + 1013904223) >>> 0; const swap = Math.floor((state / 4294967296) * (index + 1)); [next[index], next[swap]] = [next[swap], next[index]]; } return next; }
function hashSeed(seed: string) { let hash = 2166136261; for (const char of seed) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); } return hash >>> 0; }
function isClientOperationId(value: string) { return /^[a-zA-Z0-9_-]{8,100}$/.test(value); }
function isRecallRating(value: unknown): value is RecallRating { return value === "forgot" || value === "hard" || value === "good" || value === "easy"; }
function isFlashcardDifficulty(value: unknown): value is FlashcardDifficulty { return value === "hard" || value === "easy"; }
function targetText(word: TeableRecord<WordFields>) { return (word.fields.display_text || word.fields.lemma || "").trim(); }
function withTimeout<T>(promise: Promise<T>, timeoutMs: number) { return new Promise<T>((resolve, reject) => { const timer = setTimeout(() => reject(new Error("Flashcard generation timed out.")), timeoutMs); promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); }); }); }
function isStoredFlashcard(value: unknown): value is Flashcard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<Flashcard>;
  return typeof card.id === "string" && typeof card.sessionId === "string" && ["target_to_native", "native_to_target", "cloze", "listening"].includes(card.type ?? "") && typeof card.targetWordId === "string" && Array.isArray(card.supportingWordIds) && typeof card.prompt === "string" && typeof card.expectedAnswer === "string" && Array.isArray(card.acceptedAnswers) && typeof card.translation === "string" && typeof card.difficulty === "number";
}

export function flashcardToRecord(card: Flashcard, sessionId: string, userId: string, initialPosition: number, createdAt: string): FlashcardFields {
  return {
    user_id: userId,
    practice_session_id: sessionId,
    target_word_id: card.targetWordId,
    // Blank on legacy/synthetic-sense cards: their reviews update the word directly.
    target_sense_id: card.targetSenseId ?? "",
    supporting_word_ids: JSON.stringify(card.supportingWordIds),
    card_type: card.type,
    prompt: card.prompt,
    expected_answer: card.expectedAnswer,
    accepted_answers: JSON.stringify(card.acceptedAnswers),
    translation: card.translation,
    explanation: card.explanation ?? "",
    sentence: card.sentence ?? "",
    audio_text: card.audioText ?? "",
    difficulty: card.difficulty,
    initial_position: initialPosition,
    generation_source: card.generationSource ?? (card.type === "cloze" ? "ai" : "deterministic"),
    created_at: createdAt
  };
}

export function flashcardRecordToCard(record: TeableRecord<FlashcardFields>): Flashcard {
  return {
    id: record.id,
    sessionId: record.fields.practice_session_id,
    // Cards "translation" (palavras novas) nunca chegam aqui: os chamadores
    // filtram por sessões do tipo flashcards; isValidFlashcard também rejeita.
    type: record.fields.card_type as Flashcard["type"],
    targetWordId: record.fields.target_word_id,
    // Legacy frozen cards have no target_sense_id: undefined keeps them on the
    // legacy review path (the SRS update writes the word directly).
    targetSenseId: record.fields.target_sense_id || undefined,
    supportingWordIds: parseStringArray(record.fields.supporting_word_ids),
    prompt: record.fields.prompt,
    expectedAnswer: record.fields.expected_answer,
    acceptedAnswers: parseStringArray(record.fields.accepted_answers),
    translation: record.fields.translation,
    explanation: record.fields.explanation || undefined,
    sentence: record.fields.sentence || undefined,
    audioText: record.fields.audio_text || undefined,
    difficulty: Number(record.fields.difficulty || 1),
    generationSource: record.fields.generation_source
  };
}

function attemptRecordToAnswer(record: TeableRecord<FlashcardAttemptFields>) {
  return {
    clientAttemptId: record.fields.client_attempt_id,
    cardId: record.fields.flashcard_id,
    presentationNumber: Number(record.fields.presentation_number),
    userAnswer: record.fields.user_answer,
    matchResult: record.fields.match_result as FlashcardAnswer["matchResult"],
    suggestedRating: record.fields.suggested_rating,
    rating: record.fields.final_rating,
    forgot: !record.fields.user_answer && record.fields.final_rating === "forgot",
    usedSpeech: Boolean(record.fields.used_speech),
    responseTimeMs: Number(record.fields.response_time_ms || 0),
    audioReplayCount: Number(record.fields.audio_replay_count || 0),
    usedSlowAudio: Boolean(record.fields.used_slow_audio),
    answeredAfterAudioReplay: Boolean(record.fields.answered_after_audio_replay),
    reviewApplied: Boolean(record.fields.review_applied),
    audioFailed: Boolean(record.fields.audio_failed)
  };
}

function compareAttemptRecords(a: TeableRecord<FlashcardAttemptFields>, b: TeableRecord<FlashcardAttemptFields>) {
  return dateValue(a.fields.created_at || a.createdTime) - dateValue(b.fields.created_at || b.createdTime) || a.id.localeCompare(b.id);
}

function parseStringArray(value: string | undefined) { try { const parsed = JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []; } catch { return []; } }
function parseJson(value: string | undefined): Record<string, unknown> { try { const parsed = JSON.parse(value || "{}"); return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {}; } catch { return {}; } }
function safeErrorType(error: unknown) { return error instanceof LearningStateError ? `learning_state_${error.status}` : error instanceof Error ? error.name.slice(0, 80) : "unknown"; }

async function assertOwnedFlashcardSnapshot(sessionId: string, userId: string, profile: TeableRecord<LanguageProfileFields>) {
  const sessions = await getTeableClient().listRecordsWhereAll<PracticeSessionFields>("practiceSessions", [
    { field: "user_id", value: userId }, { field: "language_profile_id", value: profile.id }
  ]);
  const session = sessions.find(record => record.id === sessionId && record.fields.user_id === userId && record.fields.language_profile_id === profile.id && record.fields.type === "flashcards");
  if (!session) throw new LearningStateError("Sessão de treino não encontrada.", 404);
  return assertRequestSessionCompatibility(session.fields, profile.fields.language_code);
}

/** Recheck legacy/resumed cards before display or scoring. Other senses used as
 * accepted answers must also be actual meanings, not just stored strings. */
export async function assertReviewCardMeanings(cards: readonly Flashcard[], language: string, nativeLanguage = "pt-BR") {
  await assertVerifiedMeanings(cards.flatMap(card => {
    const lemma = card.type === "target_to_native" ? card.prompt
      : card.type === "listening" ? card.audioText || "" : card.expectedAnswer;
    const translations = card.type === "target_to_native" || card.type === "listening"
      ? [card.expectedAnswer, ...card.acceptedAnswers] : [card.translation];
    return translations.map((translation, index) => ({ id: `${card.id}:${index}`, lemma, translation }));
  }), language, nativeLanguage);
}
