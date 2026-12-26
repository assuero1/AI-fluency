import { interfaceLocaleFor, normalizeNativeLanguage, translateUi, type NativeLanguageCode } from "@talkito/contracts";
import { readSessionLanguageSnapshot, pedagogicalLanguageName, getLanguageRequest, getRequestLanguageContext, assertOriginalContentCompatibility } from "./language-context";
import { createChatCompletion } from "@/lib/ai/client";
import { clampPausedMs } from "./chat-elapsed";
import { getTeableClient, TeableRecord } from "@/lib/supabase/client";
import {
  ConversationFields,
  CorrectionFields,
  getConversation,
  MessageFields,
  startConversation,
  WordFields,
  WordUsageSummaryFields
} from "./conversations";
import { DailyFeedbackFields } from "./home";
import { getActiveLanguageProfile, getSessionUser } from "./profile";
import { LearningStateError } from "./access";
import {
  getConversationSummaryAvailability,
  hasCompleteConversationSummaryFeedback,
  isMutableConversationStatus
} from "./conversation-state";
import { createTopic } from "./topics";
import { normalizeStoredInteractionMode } from "./chat-contracts";
import { listSensesByWordIds } from "./word-senses";
import type { PracticeSessionFields } from "./flashcards";
import { dateKeyInTimeZone, dayKeyFromDateColumn, DEFAULT_TIMEZONE, resolveTimeZone } from "./tz";
import { evaluateAchievements } from "./achievements";
import { syncStreakForUser } from "./streak";
import { awardQuestXpIfNew, awardXp, XP_AMOUNTS } from "./xp";
import { buildDailyQuests, collectQuestInputs } from "./quests";
import { getDailyNewCardsQuota } from "./profile";

type ConversationSummary = {
  correction_score?: number;
  fluency_score?: number;
  strengths?: string;
  weaknesses?: string;
  recommended_focus?: string;
  recurring_errors?: string[];
  suggested_topics?: Array<{
    title: string;
    reason: string;
  }>;
};

export type CalendarDay = {
  date: string;
  day: number;
  hasFeedback: boolean;
  hasPractice: boolean;
  correctionScore?: number;
  fluencyScore?: number;
  flashcardMinutes: number;
  flashcardWords: number;
  flashcardCorrect: number;
  intensity: number;
};

export type CalendarSuggestion = {
  title: string;
  reason: string;
};

const COMPLETION_CACHE_TTL_MS = 30_000;
const MAX_COMPLETION_CACHE_ENTRIES = 24;
const completionCache = new Map<string, { expiresAt: number; value: Awaited<ReturnType<typeof buildCompletionSummary>> }>();

const conversationEndLocks = new Map<string, Promise<Awaited<ReturnType<typeof finalizeConversation>>>>();

type ConversationEndOptions = { pausedMs?: number; beforeCompletion?: () => Promise<unknown> };

export async function endConversation(conversationId: string, options: ConversationEndOptions = {}) {
  // Serializes concurrent /end calls for the same conversation: the second call
  // waits for the first, then sees the completed status below and returns the
  // persisted result instead of creating a duplicate daily feedback.
  const previous = conversationEndLocks.get(conversationId) ?? Promise.resolve(undefined);
  const current = previous.catch(() => undefined).then(() => finalizeConversation(conversationId, options));
  conversationEndLocks.set(conversationId, current);
  try {
    return await current;
  } finally {
    if (conversationEndLocks.get(conversationId) === current) conversationEndLocks.delete(conversationId);
  }
}

async function finalizeConversation(conversationId: string, options: ConversationEndOptions = {}) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  const sessionUser = await getSessionUser();
  const timeZone = resolveTimeZone(sessionUser?.fields?.timezone);
  const wasCompleted = context.conversation.fields.status === 'completed';
  if (wasCompleted && context.conversation.fields.completion_review && context.conversation.fields.completion_review.status !== 'ready') throw new LearningStateError('A avaliação desta conversa ainda não está disponível.', 409);
  if (!isMutableConversationStatus(context.conversation.fields.status)) {
    if (!wasCompleted) throw new LearningStateError("Esta conversa não pode ser encerrada neste estado.");
    await options.beforeCompletion?.();
    try {
      const result = await getPersistedCompletion(context, timeZone);
      if (context.conversation.fields.completion_effects_pending) await recoverConversationXp(context, sessionUser, timeZone);
      return result;
    } catch (error) {
      // Historical partial completions can have a status but no feedback.
      // Repair only this requested conversation; never reopen it for messages.
      if (!(error instanceof LearningStateError) || error.status !== 409) throw error;
    }
  }
  // O dia do feedback é o dia LOCAL do usuário (22h de São Paulo é o mesmo dia),
  // então todo o cálculo/persistência usa o fuso do perfil.
  const client = getTeableClient();
  const endedAt = wasCompleted ? context.conversation.fields.ended_at || context.conversation.fields.started_at : new Date().toISOString();
  // Start independent work together, but read word totals only after durable
  // credits and never persist completion if its prerequisite fails.
  const credits = wasCompleted ? Promise.resolve() : Promise.resolve().then(() => options.beforeCompletion?.());
  const supportingData = Promise.all([
    credits.then(() => client.listRecordsWhereAll<WordFields>("words", [
      { field: "user_id", value: context.conversation.fields.user_id },
      { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
    ])),
    client.listRecords<DailyFeedbackFields>("dailyFeedbacks", 180),
    client.listRecords<ConversationFields>("conversations", 300),
    credits.then(() => client.listRecordsWhere<WordUsageSummaryFields>("wordUsageSummaries", "conversation_id", context.conversation.id))
  ]);
  // The summary model can work from the transcript and corrections. Starting it
  // now overlaps its latency with the database reads needed for persistence.
  const summaryRequest = generateConversationSummary(
    context.conversation,
    context.topicTitle,
    context.messages,
    context.corrections,
    [],
    readSessionLanguageSnapshot(context.conversation.fields, context.profile?.fields.language_code ?? "en").nativeLanguageCode
  );
  const [[words, feedbacks, conversations, usageSummaries], summary] = await Promise.all([
    supportingData,
    summaryRequest
  ]);

  const conversationWords: TeableRecord<WordFields>[] = [];
  const pausedMs = clampPausedMs(options.pausedMs ?? 0, context.conversation.fields.started_at);
  const durationSeconds = wasCompleted ? Math.max(0, Number(context.conversation.fields.duration_seconds ?? 0)) : Math.max(
    0,
    Math.round((new Date(endedAt).getTime() - new Date(context.conversation.fields.started_at).getTime() - pausedMs) / 1000)
  );

  // Feedback is idempotent by conversation ID; publish completed only after it
  // exists, so neither half of a failed write can strand the next retry.
  const dailyFeedback = await saveDailyFeedback(
      context.conversation,
      context.corrections,
      conversationWords,
      summary,
      endedAt,
      { feedbacks, conversations, timeZone }
    );
  const completedConversation = await client.updateRecord<ConversationFields>("conversations", context.conversation.id, {
      status: "completed",
      ended_at: endedAt,
      duration_seconds: durationSeconds,
      summary: summary.recommended_focus ?? summary.strengths ?? "Conversa concluída.",
      ...(!wasCompleted ? { completion_effects_pending: true } : {})
    });

  await client.createEvent(context.conversation.fields.user_id, "conversation_completed", {
    conversation_id: context.conversation.id,
    daily_feedback_id: dailyFeedback.id,
    correction_score: dailyFeedback.fields.correction_score,
    fluency_score: dailyFeedback.fields.fluency_score,
    new_words_count: dailyFeedback.fields.new_words_count
  });

  // Conquistas: best-effort; nunca derrubam a conclusão da conversa.
  const achievementsUnlocked = await evaluateAchievements(context.conversation.fields.user_id).catch(() => []);

  if (!wasCompleted || context.conversation.fields.completion_effects_pending) await recoverConversationXp(context, sessionUser, timeZone);

  const completionSummary = buildCompletionSummary(context, completedConversation, dailyFeedback, usageSummaries, words);
  if (completionCache.size >= MAX_COMPLETION_CACHE_ENTRIES) {
    const oldestKey = completionCache.keys().next().value;
    if (oldestKey) completionCache.delete(oldestKey);
  }
  completionCache.set(conversationId, { expiresAt: Date.now() + COMPLETION_CACHE_TTL_MS, value: completionSummary });

  return {
    conversation: completedConversation,
    dailyFeedback,
    words: conversationWords,
    corrections: context.corrections,
    achievementsUnlocked,
    redirectTo: `/resumo?conversationId=${encodeURIComponent(context.conversation.id)}`
  };
}

export async function recoverConversationXp(
  context: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  sessionUser: Awaited<ReturnType<typeof getSessionUser>>,
  timeZone: string
) {
  // A failed award leaves completion_effects_pending in the database. The next
  // completion retry uses a transactionally idempotent conversation award.
  try {
    if (context.profile) {
      const questInputs = await collectQuestInputs(
        context.conversation.fields.user_id,
        context.profile.id,
        timeZone,
        getDailyNewCardsQuota(sessionUser)
      );
      await awardQuestXpIfNew(context.conversation.fields.user_id, questInputs.dayStamp, buildDailyQuests(questInputs));
      await awardXp(context.conversation.fields.user_id, XP_AMOUNTS.conversation, "conversation", `conversation:${context.conversation.id}`);
    }
  } catch { /* durable pending flag allows retry without losing the summary */ }
}

async function getPersistedCompletion(
  context: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  timeZone: string = DEFAULT_TIMEZONE
) {
  const client = getTeableClient();
  const [dailyFeedbacks, usageSummaries, words] = await Promise.all([
    client.listRecords<DailyFeedbackFields>("dailyFeedbacks", 180),
    client.listRecordsWhere<WordUsageSummaryFields>("wordUsageSummaries", "conversation_id", context.conversation.id),
    client.listRecordsWhereAll<WordFields>("words", [
      { field: "user_id", value: context.conversation.fields.user_id },
      { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
    ])
  ]);
  const date = toDateKey(context.conversation.fields.ended_at || context.conversation.fields.started_at, timeZone);
  const dailyFeedback = dailyFeedbacks.find(
    (feedback) =>
      feedback.fields.user_id === context.conversation.fields.user_id &&
      feedback.fields.language_profile_id === context.conversation.fields.language_profile_id &&
      feedbackDayKey(feedback.fields, timeZone) === date
  );
  if (!dailyFeedback) throw new LearningStateError("O feedback desta conversa ainda não está disponível.", 409);
  if (dailyFeedback.fields.content_language_snapshots) {
    let hasContribution = false;
    try {
      const snapshots = JSON.parse(dailyFeedback.fields.content_language_snapshots) as Record<string, unknown>;
      hasContribution = Boolean(snapshots && Object.prototype.hasOwnProperty.call(snapshots, context.conversation.id));
    } catch { /* a corrupt archive must not masquerade as this conversation's feedback */ }
    if (!hasContribution) throw new LearningStateError("O feedback desta conversa ainda não está disponível.", 409);
  }
  const wordIds = new Set(
    usageSummaries
      .filter((summary) => summary.fields.conversation_id === context.conversation.id)
      .map((summary) => summary.fields.word_id)
  );
  return {
    conversation: context.conversation,
    dailyFeedback,
    words: words.filter((word) => wordIds.has(word.id)),
    corrections: context.corrections,
    redirectTo: `/resumo?conversationId=${encodeURIComponent(context.conversation.id)}`
  };
}

export async function getConversationSummary(conversationId: string, preloadedContext?: NonNullable<Awaited<ReturnType<typeof getConversation>>>) {
  // Cached summaries contain the transcript and vocabulary. Reuse the same
  // owner/profile and language compatibility checks as an uncached read.
  const context = preloadedContext ?? await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);

  const cached = completionCache.get(conversationId);
  if (cached) {
    completionCache.delete(conversationId);
    if (cached.expiresAt > Date.now()) return withVocabularyUsageStats(cached.value);
  }
  if (getConversationSummaryAvailability(context.conversation.fields.status, true) === "not_completed") {
    throw new LearningStateError("Finalize esta conversa antes de abrir o resumo.", 409);
  }

  const client = getTeableClient();
  const summaryScopeFilters = [
    { field: "user_id", value: context.conversation.fields.user_id },
    { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
  ];
  const [dailyFeedbacks, usageSummaries, words] = await Promise.all([
    client.listRecordsWhereAll<DailyFeedbackFields>("dailyFeedbacks", summaryScopeFilters),
    client.listRecordsWhere<WordUsageSummaryFields>("wordUsageSummaries", "conversation_id", context.conversation.id),
    client.listRecordsWhereAll<WordFields>("words", summaryScopeFilters)
  ]);

  const timeZone = resolveTimeZone((await getSessionUser())?.fields?.timezone);
  const feedbackDate = toDateKey(context.conversation.fields.ended_at || context.conversation.fields.started_at, timeZone);
  const dailyFeedback =
    dailyFeedbacks.find(
      (feedback) =>
        feedback.fields.user_id === context.conversation.fields.user_id &&
        feedback.fields.language_profile_id === context.conversation.fields.language_profile_id &&
        feedbackDayKey(feedback.fields, timeZone) === feedbackDate
    ) ?? null;

  const hasCompleteFeedback = Boolean(
    dailyFeedback &&
      hasCompleteConversationSummaryFeedback({
        correctionScore: dailyFeedback.fields.correction_score,
        newWordsCount: dailyFeedback.fields.new_words_count,
        recommendedFocus: dailyFeedback.fields.recommended_focus,
        strengths: dailyFeedback.fields.strengths
      })
  );

  if (getConversationSummaryAvailability(context.conversation.fields.status, hasCompleteFeedback) === "feedback_pending") {
    throw new LearningStateError("O feedback desta conversa ainda não está disponível.", 409);
  }

  const conversationUsage = usageSummaries.filter((summary) => summary.fields.conversation_id === context.conversation.id);
  const conversationWords = words.filter((word) =>
    conversationUsage.some((summary) => summary.fields.word_id === word.id)
  );

  return withVocabularyUsageStats({
    ...context,
    dailyFeedback: dailyFeedback!,
    words: conversationWords,
    vocabularyWords: words
  });
}

/**
 * Acrescenta usos por sentido das palavras da conversa e o contador de
 * palavras do banco nunca usadas. Roda sobre o resumo fresco e sobre o valor
 * do completionCache (que não carrega esses campos).
 */
async function withVocabularyUsageStats<T extends { words: TeableRecord<WordFields>[]; vocabularyWords: TeableRecord<WordFields>[] }>(summary: T) {
  const sensesByWord = await listSensesByWordIds(summary.words.map((word) => word.id));
  return {
    ...summary,
    wordSensesUsage: summary.words.flatMap((word) =>
      (sensesByWord.get(word.id) ?? []).map((sense) => ({
        wordId: word.id,
        translation: sense.fields.translation ?? "",
        isPrimary: sense.fields.is_primary === true,
        totalUses: Number(sense.fields.total_uses ?? 0)
      }))
    ),
    unusedWordCount: summary.vocabularyWords.filter((word) => Number(word.fields.total_uses ?? 0) === 0).length
  };
}

function buildCompletionSummary(
  context: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  conversation: TeableRecord<ConversationFields>,
  dailyFeedback: TeableRecord<DailyFeedbackFields>,
  usageSummaries: TeableRecord<WordUsageSummaryFields>[],
  words: TeableRecord<WordFields>[]
) {
  const conversationUsage = usageSummaries.filter((summary) => summary.fields.conversation_id === conversation.id);
  const wordIds = new Set(conversationUsage.map((summary) => summary.fields.word_id));
  return {
    ...context,
    conversation,
    dailyFeedback,
    words: words.filter((word) => wordIds.has(word.id)),
    vocabularyWords: words
  };
}

export async function addSavedWordsToDailyFeedback(conversation: TeableRecord<ConversationFields>, count: number) {
  const timeZone = resolveTimeZone((await getSessionUser())?.fields?.timezone);
  return addLearnedWordsToDailyFeedback(
    conversation.fields.user_id,
    conversation.fields.language_profile_id,
    toDateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone),
    count,
    timeZone
  );
}

/** Incrementa new_words_count do feedback do dia (usado por conversas e pela sessão de palavras novas). */
export async function addLearnedWordsToDailyFeedback(userId: string, profileId: string, dateKey: string, count: number, timeZone: string = DEFAULT_TIMEZONE) {
  if (count <= 0) return;
  const client = getTeableClient();
  const feedbacks = await client.listRecords<DailyFeedbackFields>("dailyFeedbacks", 180);
  const feedback = feedbacks.find((item) =>
    item.fields.user_id === userId &&
    item.fields.language_profile_id === profileId &&
    feedbackDayKey(item.fields, timeZone) === dateKey
  );
  if (feedback) {
    await client.updateRecord<DailyFeedbackFields>("dailyFeedbacks", feedback.id, {
      new_words_count: Number(feedback.fields.new_words_count ?? 0) + count
    });
  }
}

export async function getCalendarData(monthInput?: string) {
  const client = getTeableClient();
  const user = await getSessionUser();
  const timeZone = resolveTimeZone(user.fields.timezone);
  const profile = await getActiveLanguageProfile(user);
  const scopeFilters = profile
    ? [
        { field: "user_id", value: user.id },
        { field: "language_profile_id", value: profile.id }
      ]
    : null;
  const [dailyFeedbacks, conversations, practiceSessions] = scopeFilters
    ? await Promise.all([
        client.listRecordsWhereAll<DailyFeedbackFields>("dailyFeedbacks", scopeFilters),
        client.listRecordsWhereAll<ConversationFields>("conversations", scopeFilters),
        client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters)
      ])
    : [[], [], []];
  const request = await getLanguageRequest();
  for (const feedback of dailyFeedbacks) assertOriginalContentCompatibility(request, feedback.fields.native_language_code);
  const snapshot = buildCalendarMonthSnapshot({ month: monthInput, timeZone, now: new Date(), dailyFeedbacks, conversations, practiceSessions });
  const { year, month } = normalizeCalendarMonth(snapshot.month);
  const streakState = await syncStreakForUser(user.id, { timeZone });

  return {
    ...snapshot,
    streak: streakState.streak,
    monthLabel: new Intl.DateTimeFormat(interfaceLocaleFor(normalizeNativeLanguage(user.fields.native_language_code)), { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(year, month - 1, 1))
    )
  };
}

export function buildCalendarMonthSnapshot(input: {
  month?: string;
  timeZone: string;
  now: Date;
  dailyFeedbacks: Array<TeableRecord<Pick<DailyFeedbackFields, 'date' | 'created_at' | 'correction_score' | 'fluency_score' | 'suggested_topics'>>>;
  conversations: Array<TeableRecord<Pick<ConversationFields, 'status' | 'started_at' | 'ended_at' | 'duration_seconds'>>>;
  practiceSessions: Array<TeableRecord<{
    type: string; status?: string; started_at?: string; ended_at?: string; duration_seconds?: number;
    selected_word_count?: number; correct_count?: number;
  }>>;
}) {
  const timeZone = resolveTimeZone(input.timeZone);
  const { year, month, key } = normalizeCalendarMonth(input.month, input.now, timeZone);
  const validFeedbacks = input.dailyFeedbacks.filter((feedback) => feedbackDayKey(feedback.fields, timeZone));
  const sorted = [...validFeedbacks].sort((a, b) => dateNumber(b.fields.date || b.fields.created_at) - dateNumber(a.fields.date || a.fields.created_at));
  const feedbackByDate = new Map<string, typeof validFeedbacks[number]>();
  const flashcardsByDate = new Map<string, { seconds: number; words: number; correct: number }>();
  const practiceSecondsByDate = new Map<string, number>();
  // Conversation sessions mirror conversations and must not be counted twice.
  const completedPractice = input.practiceSessions.filter((item) =>
    ["flashcards", "new_words"].includes(item.fields.type) && item.fields.status === "completed");
  for (const session of completedPractice) {
    const date = safeDateKey(session.fields.ended_at || session.fields.started_at, timeZone);
    if (!date || !date.startsWith(key)) continue;
    const seconds = Math.max(0, Number(session.fields.duration_seconds ?? 0));
    practiceSecondsByDate.set(date, (practiceSecondsByDate.get(date) ?? 0) + seconds);
    if (session.fields.type !== "flashcards") continue;
    const current = flashcardsByDate.get(date) ?? { seconds: 0, words: 0, correct: 0 };
    current.seconds += seconds;
    current.words += Number(session.fields.selected_word_count ?? 0);
    current.correct += Number(session.fields.correct_count ?? 0);
    flashcardsByDate.set(date, current);
  }
  for (const feedback of sorted) {
    const date = feedbackDayKey(feedback.fields, timeZone);
    if (date && date.startsWith(key) && !feedbackByDate.has(date)) feedbackByDate.set(date, feedback);
  }
  const conversationSecondsByDate = new Map<string, number>();
  for (const conversation of input.conversations.filter((item) => item.fields.status === "completed")) {
    const date = safeDateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone);
    if (!date) continue;
    conversationSecondsByDate.set(date, (conversationSecondsByDate.get(date) ?? 0) + Math.max(0, Number(conversation.fields.duration_seconds ?? 0)));
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days: CalendarDay[] = Array.from({ length: daysInMonth }, (_, index) => {
    const day = index + 1;
    const date = `${key}-${String(day).padStart(2, "0")}`;
    const feedback = feedbackByDate.get(date);
    const flashcards = flashcardsByDate.get(date) ?? { seconds: 0, words: 0, correct: 0 };
    const practiceSeconds = Number(conversationSecondsByDate.get(date) ?? 0) + Number(practiceSecondsByDate.get(date) ?? 0);
    return {
      date,
      day,
      hasFeedback: Boolean(feedback),
      hasPractice: conversationSecondsByDate.has(date) || practiceSecondsByDate.has(date),
      correctionScore: feedback?.fields.correction_score,
      fluencyScore: feedback?.fields.fluency_score,
      flashcardMinutes: Math.round(flashcards.seconds / 60),
      flashcardWords: flashcards.words,
      flashcardCorrect: flashcards.correct,
      intensity: heatIntensity(practiceSeconds / 60)
    };
  });
  const latestFeedback = sorted[0] ?? null;
  const monthConversations = input.conversations.filter((conversation) =>
    conversation.fields.status === "completed" &&
    safeDateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone)?.startsWith(key)
  );
  const totalPracticeSeconds = monthConversations.reduce((sum, item) => sum + Math.max(0, Number(item.fields.duration_seconds ?? 0)), 0) + [...practiceSecondsByDate.values()].reduce((sum, seconds) => sum + seconds, 0);
  const sevenDaysAgo = input.now.getTime() - 7 * 86400000;
  const weekPracticeSeconds = [...input.conversations.filter((item) => item.fields.status === "completed"), ...completedPractice]
    .filter((item) => {
      const timestamp = new Date(item.fields.ended_at || item.fields.started_at || '').getTime();
      return timestamp >= sevenDaysAgo && timestamp <= input.now.getTime();
    })
    .reduce((sum, item) => sum + Math.max(0, Number(item.fields.duration_seconds ?? 0)), 0);

  return {
    month: key,
    today: dateKeyInTimeZone(input.now, timeZone),
    timeZone,
    previousMonth: shiftMonth(key, -1),
    nextMonth: shiftMonth(key, 1),
    firstWeekday,
    days,
    feedbackCount: feedbackByDate.size,
    conversationCount: monthConversations.length,
    totalPracticeSeconds,
    weekPracticeSeconds,
    latestFeedback,
    suggestedTopics: parseSuggestedTopics(latestFeedback?.fields.suggested_topics)
  };
}

export type FeedbackLanguageHistory = {
  conversationId: string;
  nativeLanguageCode: NativeLanguageCode;
  strengths: string;
  weaknesses: string;
  recommendedFocus: string;
  recurringErrors: string[];
  suggestedTopics: CalendarSuggestion[];
};

/** Original feedback text remains in its immutable language; malformed archives are ignored. */
export function parseFeedbackLanguageHistory(raw?: string): FeedbackLanguageHistory[] {
  if (!raw) return [];
  try {
    const archive: unknown = JSON.parse(raw);
    if (!archive || typeof archive !== "object" || Array.isArray(archive)) return [];
    return Object.entries(archive).flatMap(([conversationId, value]) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const item = value as Record<string, unknown>;
      if (!["pt-BR", "es", "en"].includes(String(item.nativeLanguageCode))) return [];
      const text = (key: string) => typeof item[key] === "string" ? item[key] as string : "";
      return [{ conversationId, nativeLanguageCode: item.nativeLanguageCode as NativeLanguageCode,
        strengths: text("strengths"), weaknesses: text("weaknesses"), recommendedFocus: text("recommended_focus"),
        recurringErrors: Array.isArray(item.recurring_errors) ? item.recurring_errors.filter((entry): entry is string => typeof entry === "string") : [],
        suggestedTopics: Array.isArray(item.suggested_topics) ? item.suggested_topics.flatMap((entry) => {
          if (!entry || typeof entry !== "object" || typeof entry.title !== "string" || typeof entry.reason !== "string") return [];
          return [{ title: entry.title, reason: entry.reason }];
        }) : [] }];
    });
  } catch { return []; }
}

export async function getDailyFeedback(date: string) {
  if (!isDateKey(date)) return null;

  const client = getTeableClient();
  const user = await getSessionUser();
  const timeZone = resolveTimeZone(user.fields.timezone);
  const profile = await getActiveLanguageProfile(user);
  const scopeFilters = profile
    ? [
        { field: "user_id", value: user.id },
        { field: "language_profile_id", value: profile.id }
      ]
    : null;
  const [dailyFeedbacks, conversations, practiceSessions] = scopeFilters
    ? await Promise.all([
        client.listRecordsWhereAll<DailyFeedbackFields>("dailyFeedbacks", scopeFilters),
        client.listRecordsWhereAll<ConversationFields>("conversations", scopeFilters),
        client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters)
      ])
    : [[], [], []];
  const feedback = sortFeedbacks(
    dailyFeedbacks.filter(
      (item) => feedbackDayKey(item.fields, timeZone) === date
    )
  )[0] ?? null;
  const request = await getLanguageRequest();
  if (feedback) assertOriginalContentCompatibility(request, feedback.fields.native_language_code);
  for (const conversation of conversations) if (conversation.fields.status === 'completed' && safeDateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone) === date) assertOriginalContentCompatibility(request, conversation.fields.native_language_code);
  const completedConversations = conversations
    .filter((conversation) => {
      const day = safeDateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone);
      return conversation.fields.status === "completed" && day === date;
    })
    .sort((a, b) => new Date(b.fields.ended_at || b.fields.started_at).getTime() - new Date(a.fields.ended_at || a.fields.started_at).getTime())
    .map((conversation) => ({
      id: conversation.id,
      nativeLanguageCode: readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? "en").nativeLanguageCode,
      title: conversation.fields.Name || translateUi(interfaceLocaleFor(normalizeNativeLanguage(user.fields.native_language_code)), "server.home.freeConversation"),
      summary: conversation.fields.summary || translateUi(interfaceLocaleFor(readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? "en").nativeLanguageCode), "server.calendar.finished"),
      durationSeconds: Number(conversation.fields.duration_seconds ?? 0)
    }));

  return {
    date,
    feedback,
    completedConversations,
    completedPracticeSessions: practiceSessions
      .filter((session) => session.fields.status === 'completed' &&
        ['flashcards', 'new_words'].includes(session.fields.type) &&
        safeDateKey(session.fields.ended_at || session.fields.started_at, timeZone) === date)
      .sort((a, b) => dateNumber(b.fields.ended_at || b.fields.started_at) - dateNumber(a.fields.ended_at || a.fields.started_at))
      .map((session) => ({ id: session.id, type: session.fields.type as 'flashcards' | 'new_words', durationSeconds: Math.max(0, Number(session.fields.duration_seconds ?? 0)) })),
    feedbackLanguageHistory: parseFeedbackLanguageHistory(feedback?.fields.content_language_snapshots),
    recurringErrors: parseRecurringErrors(feedback?.fields.recurring_errors),
    suggestedTopics: parseSuggestedTopics(feedback?.fields.suggested_topics)
  };
}

export async function startCalendarPractice(date: string) {
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  const context = await getRequestLanguageContext(user.fields, profile?.fields ?? { language_code: "en" });
  const locale = interfaceLocaleFor(context.nativeLanguageCode);
  const detail = await getDailyFeedback(date);
  if (!detail?.feedback) throw new Error(translateUi(locale, "server.calendar.missing"));

  const feedback = detail.feedback;
  const focus = feedback.fields.recommended_focus || feedback.fields.weaknesses || translateUi(locale, "server.calendar.focus");
  const errors = detail.recurringErrors.join(", ");
  const title = translateUi(locale, "server.calendar.title", { focus: shortText(focus, 54) });
  const reason = [
    translateUi(locale, "server.calendar.resume", { date: formatDateLabel(date, locale) }),
    translateUi(locale, "server.calendar.mainFocus", { focus }),
    errors ? translateUi(locale, "server.calendar.errors", { errors }) : translateUi(locale, "server.calendar.examples"),
    translateUi(locale, "server.calendar.instruction")
  ].join(" ");
  const created = await createTopic({
    title,
    source: "calendar_based",
    reason,
    relatedFeedbackId: feedback.id,
    difficulty: undefined
  });
  const result = await startConversation({
    topicId: created.topic.id,
    title,
    mode: "calendar_focus",
    source: "calendar_based",
    reason,
    vocabularyModel: "surface-v1",
    vocabularyPolicy: "hunt-words-only-v1"
  });

  await getTeableClient().createEvent(created.user.id, "calendar_feedback_practice_started", {
    date,
    daily_feedback_id: feedback.id,
    topic_id: created.topic.id,
    conversation_id: result.conversation.id,
    focus
  });

  return result;
}

async function generateConversationSummary(
  conversation: TeableRecord<ConversationFields>,
  topicTitle: string,
  messages: TeableRecord<MessageFields>[],
  corrections: TeableRecord<CorrectionFields>[],
  words: TeableRecord<WordFields>[],
  nativeLanguageCode: NativeLanguageCode = "pt-BR"
): Promise<Required<ConversationSummary>> {
  const transcript = messages
    .slice(-12)
    .map((message) => `${message.fields.role}: ${message.fields.text}`)
    .join("\n");
  const correctionList = corrections
    .map((correction) => `${correction.fields.original_text} -> ${correction.fields.corrected_text}`)
    .join("; ");
  const wordList = words.map((word) => word.fields.display_text || word.fields.lemma).join(", ");

  try {
    const ai = await createChatCompletion(
      [
        {
          role: "system",
          content:
            `Você gera resumo pedagógico de uma conversa de aprendizado de línguas. Todos os textos, títulos e recomendações devem estar em ${pedagogicalLanguageName(nativeLanguageCode)}; exemplos e citações preservam o idioma alvo. Responda somente JSON válido.`
        },
        {
          role: "user",
          content: [
            `Tema: ${topicTitle}`,
            `Modo: ${conversation.fields.mode}`,
            `Tipo de interação: ${normalizeStoredInteractionMode(conversation.fields.interaction_mode)}`,
            `Transcrição:\n${transcript}`,
            `Correções: ${correctionList || "nenhuma"}`,
            `Palavras: ${wordList || "nenhuma"}`,
            "Gere JSON com correction_score, fluency_score, strengths, weaknesses, recommended_focus, recurring_errors, suggested_topics.",
            "Scores de 0 a 10. suggested_topics é array com objetos title/reason."
          ].join("\n\n")
        }
      ],
      { temperature: 0.3, maxTokens: 420, operation: "conversation.summary", timeoutMs: 8_000, disableThinking: true }
    );
    return normalizeSummary(parseSummary(ai.content), corrections, words, nativeLanguageCode);
  } catch {
    return normalizeSummary({}, corrections, words, nativeLanguageCode);
  }
}

export async function saveDailyFeedback(
  conversation: TeableRecord<ConversationFields>,
  corrections: TeableRecord<CorrectionFields>[],
  words: TeableRecord<WordFields>[],
  summary: Required<ConversationSummary>,
  endedAt: string,
  preloaded?: {
    feedbacks: TeableRecord<DailyFeedbackFields>[];
    conversations: TeableRecord<ConversationFields>[];
    timeZone?: string;
    atomic?: boolean;
  },
  attempt = 0
) {
  const client = getTeableClient();
  const timeZone = resolveTimeZone(preloaded?.timeZone);
  const date = toDateKey(endedAt, timeZone);
  const [feedbacks, conversations] = preloaded
    ? [preloaded.feedbacks, preloaded.conversations]
    : await Promise.all([
        client.listRecords<DailyFeedbackFields>("dailyFeedbacks", 180),
        client.listRecords<ConversationFields>("conversations", 300)
      ]);
  const existing = feedbacks.find(
    (feedback) =>
      feedback.fields.user_id === conversation.fields.user_id &&
      feedback.fields.language_profile_id === conversation.fields.language_profile_id &&
      feedbackDayKey(feedback.fields, timeZone) === date
  );

  if (existing?.fields.content_language_snapshots) {
    try {
      const snapshots = JSON.parse(existing.fields.content_language_snapshots) as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(snapshots, conversation.id)) return existing;
    } catch { /* legacy/corrupt archive is repaired by the ordinary aggregation */ }
  }

  let archivedFeedbackIds = new Set<string>();
  try { archivedFeedbackIds = new Set(Object.keys(JSON.parse(existing?.fields.content_language_snapshots ?? '{}'))); } catch { /* Historical feedback can have no archive. */ }
  const previousCompletedCount = conversations.filter(
    (item) =>
      item.id !== conversation.id &&
      item.fields.status === "completed" &&
      (!preloaded?.atomic || !item.fields.completion_review || item.fields.completion_review.status === 'ready' || archivedFeedbackIds.has(item.id)) &&
      item.fields.user_id === conversation.fields.user_id &&
      item.fields.language_profile_id === conversation.fields.language_profile_id &&
      toDateKey(item.fields.ended_at || item.fields.started_at, timeZone) === date
  ).length;
  const fields = aggregateDailyFeedback(existing?.fields, summary, words.length, Math.max(1, previousCompletedCount), {
    Name: date,
    user_id: conversation.fields.user_id,
    language_profile_id: conversation.fields.language_profile_id,
    date,
    created_at: existing?.fields.created_at ?? endedAt
  }, { nativeLanguageCode: readSessionLanguageSnapshot(conversation.fields, "en").nativeLanguageCode, conversationId: conversation.id });

  if (!preloaded?.atomic) return existing
    ? client.updateRecord<DailyFeedbackFields>("dailyFeedbacks", existing.id, fields)
    : client.createRecord<DailyFeedbackFields>("dailyFeedbacks", fields);
  try {
    if (existing) {
      const updated = await client.updateDailyFeedbackIfSnapshot<DailyFeedbackFields>(existing.id, existing.fields.content_language_snapshots, fields);
      if (updated) return updated;
    } else {
      return await client.createRecord<DailyFeedbackFields>('dailyFeedbacks', fields);
    }
  } catch (error) {
    if (!(error instanceof Error && 'status' in error && error.status === 409)) throw error;
  }
  if (attempt >= 3) throw new LearningStateError('O feedback está sendo atualizado. Tente novamente.', 503);
  const scope = [{ field: 'user_id', value: conversation.fields.user_id }, { field: 'language_profile_id', value: conversation.fields.language_profile_id }];
  const fresh = await client.listRecordsWhereAll<DailyFeedbackFields>('dailyFeedbacks', scope);
  return saveDailyFeedback(conversation, corrections, words, summary, endedAt, { ...preloaded, feedbacks: fresh }, attempt + 1);
}

export function aggregateDailyFeedback(
  existing: DailyFeedbackFields | undefined,
  summary: Required<ConversationSummary>,
  newWords: number,
  previousSessions: number,
  identity: Pick<DailyFeedbackFields, "user_id" | "language_profile_id" | "date" | "created_at"> & { Name?: string },
  content?: { nativeLanguageCode: NativeLanguageCode; conversationId: string }
): DailyFeedbackFields & { Name?: string } {
  const previousWeight = existing ? Math.max(1, previousSessions) : 0;
  const totalWeight = previousWeight + 1;
  const sameLanguage = !content || (existing?.native_language_code ?? 'pt-BR') === content.nativeLanguageCode;
  const recurringErrors = uniqueStrings([...parseRecurringErrors(sameLanguage ? existing?.recurring_errors : undefined), ...summary.recurring_errors]);
  const suggestedTopics = uniqueSuggestedTopics([...parseSuggestedTopics(sameLanguage ? existing?.suggested_topics : undefined), ...summary.suggested_topics]);
  let archive: Record<string, unknown> = {};
  if (content) {
    if (existing?.content_language_snapshots) {
      try { const stored = JSON.parse(existing.content_language_snapshots); if (stored && typeof stored === 'object' && !Array.isArray(stored)) archive = stored; } catch { /* Legacy rows have no archive. */ }
    }
    if (existing && !Object.keys(archive).length) archive[`legacy:${existing.created_at}`] = { nativeLanguageCode: existing.native_language_code ?? 'pt-BR', strengths: existing.strengths, weaknesses: existing.weaknesses, recommended_focus: existing.recommended_focus, recurring_errors: parseRecurringErrors(existing.recurring_errors), suggested_topics: parseSuggestedTopics(existing.suggested_topics) };
    archive[content.conversationId] = { nativeLanguageCode: content.nativeLanguageCode, ...summary };
  }
  return {
    ...identity,
    ...(content ? { native_language_code: content.nativeLanguageCode, content_language_snapshots: JSON.stringify(archive) } : {}),
    strengths: summary.strengths,
    weaknesses: summary.weaknesses,
    recommended_focus: summary.recommended_focus,
    recurring_errors: JSON.stringify(recurringErrors),
    new_words_count: Number(existing?.new_words_count ?? 0) + newWords,
    correction_score: weightedScore(existing?.correction_score, summary.correction_score, previousWeight, totalWeight),
    fluency_score: weightedScore(existing?.fluency_score, summary.fluency_score, previousWeight, totalWeight),
    suggested_topics: JSON.stringify(suggestedTopics),
    created_at: identity.created_at
  };
}

function parseSummary(content: string): ConversationSummary {
  const cleaned = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as ConversationSummary;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      return JSON.parse(match[0]) as ConversationSummary;
    } catch {
      return {};
    }
  }
}

export function normalizeSummary(
  summary: ConversationSummary,
  corrections: TeableRecord<CorrectionFields>[],
  words: TeableRecord<WordFields>[],
  nativeLanguageCode: NativeLanguageCode = "pt-BR"
): Required<ConversationSummary> {
  const fallback = {
    'pt-BR': { strengths: 'Você manteve a conversa ativa e respondeu com clareza.', practice: 'Continue praticando para aumentar naturalidade e precisão.', focus: 'Expandir respostas com mais detalhes.', errorFocus: (error: string) => `Praticar ${error} em frases curtas.`, tomorrow: 'Rotina de amanhã', routineReason: 'Pratica passado, presente e planos simples.', using: (word: string) => `Usando ${word}`, vocabulary: 'Revisão de vocabulário', vocabularyReason: 'Reforça palavras capturadas na conversa.' },
    es: { strengths: 'Mantuviste la conversación activa y respondiste con claridad.', practice: 'Sigue practicando para mejorar tu naturalidad y precisión.', focus: 'Ampliar las respuestas con más detalles.', errorFocus: (error: string) => `Practicar ${error} en frases cortas.`, tomorrow: 'Rutina de mañana', routineReason: 'Practica el pasado, el presente y planes sencillos.', using: (word: string) => `Usando ${word}`, vocabulary: 'Repaso de vocabulario', vocabularyReason: 'Refuerza las palabras guardadas de la conversación.' },
    en: { strengths: 'You kept the conversation going and answered clearly.', practice: 'Keep practicing to improve your naturalness and accuracy.', focus: 'Expand your answers with more detail.', errorFocus: (error: string) => `Practice ${error} in short sentences.`, tomorrow: 'Tomorrow’s routine', routineReason: 'Practice the past, present, and simple plans.', using: (word: string) => `Using ${word}`, vocabulary: 'Vocabulary review', vocabularyReason: 'Reinforce words saved from the conversation.' },
  }[nativeLanguageCode];
  const recurringErrors = summary.recurring_errors?.length
    ? summary.recurring_errors
    : [...new Set(corrections.map((correction) => correction.fields.error_type))].slice(0, 3);

  return {
    correction_score: clampScore(summary.correction_score ?? Math.max(6, 10 - corrections.length)),
    fluency_score: clampScore(summary.fluency_score ?? (corrections.length > 2 ? 7 : 8)),
    strengths: summary.strengths?.trim() || fallback.strengths,
    weaknesses:
      summary.weaknesses?.trim() ||
      (corrections[0]?.fields.explanation ?? fallback.practice),
    recommended_focus:
      summary.recommended_focus?.trim() ||
      (recurringErrors[0] ? fallback.errorFocus(recurringErrors[0]) : fallback.focus),
    recurring_errors: recurringErrors,
    suggested_topics: summary.suggested_topics?.length
      ? summary.suggested_topics.slice(0, 3)
      : [
          {
            title: fallback.tomorrow,
            reason: fallback.routineReason
          },
          {
            title: words[0]?.fields.display_text ? fallback.using(words[0].fields.display_text) : fallback.vocabulary,
            reason: fallback.vocabularyReason
          }
        ]
  };
}

// 0 = sem prática · 1 <10min · 2 <20min · 3 <40min · 4 ≥40min
export function heatIntensity(minutes: number) {
  if (minutes <= 0) return 0;
  if (minutes < 10) return 1;
  if (minutes < 20) return 2;
  if (minutes < 40) return 3;
  return 4;
}

function clampScore(value: number) {
  return Math.max(0, Math.min(10, Math.round(value)));
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function toDateKey(value: string, timeZone: string = DEFAULT_TIMEZONE) {
  // Valores que já são chaves de dia (YYYY-MM-DD) passam direto: reconvertê-los
  // como UTC-meia-noite deslocaria a chave um dia no fuso local.
  if (DAY_KEY_PATTERN.test(value)) return value;
  return dateKeyInTimeZone(new Date(value), resolveTimeZone(timeZone));
}

function safeDateKey(value: string | undefined, timeZone: string = DEFAULT_TIMEZONE) {
  if (!value) return null;
  if (DAY_KEY_PATTERN.test(value)) return value;
  const key = dateKeyInTimeZone(new Date(value), resolveTimeZone(timeZone));
  return key || null;
}

// daily_feedbacks.date é coluna DATE: guarda o dia LOCAL como meia-noite UTC
// (artefato do tipo). Extrair a parte da data; nunca reconverter pelo fuso
// (deslocaria um dia em fusos negativos). created_at, quando usado como
// fallback, é instante real e segue pelo caminho de fuso.
function feedbackDayKey(feedback: { date?: string; created_at?: string }, timeZone: string) {
  if (feedback.date) return dayKeyFromDateColumn(feedback.date, timeZone);
  return safeDateKey(feedback.created_at, timeZone);
}

export function parseSuggestedTopics(value: string | undefined): CalendarSuggestion[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as Array<{ title?: string; reason?: string }>;
    return Array.isArray(parsed)
      ? parsed
          .filter((item) => item.title)
          .map((item) => ({ title: item.title ?? "Próximo tema", reason: item.reason ?? "Sugerido pelo feedback." }))
      : [];
  } catch {
    return [];
  }
}

export function normalizeCalendarMonth(value: string | undefined, now = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const match = value?.match(/^(\d{4})-(\d{2})$/);
  const localToday = dateKeyInTimeZone(now, resolveTimeZone(timeZone));
  const fallbackYear = Number(localToday.slice(0, 4));
  const fallbackMonth = Number(localToday.slice(5, 7));
  const year = match ? Number(match[1]) : fallbackYear;
  const month = match ? Number(match[2]) : fallbackMonth;
  const validMonth = month >= 1 && month <= 12 ? month : fallbackMonth;
  const validYear = year >= 2000 && year <= 2100 ? year : fallbackYear;
  return { year: validYear, month: validMonth, key: `${validYear}-${String(validMonth).padStart(2, "0")}` };
}

function sortFeedbacks(feedbacks: TeableRecord<DailyFeedbackFields>[]) {
  return [...feedbacks].sort(
    (a, b) => dateNumber(b.fields.date || b.fields.created_at) - dateNumber(a.fields.date || a.fields.created_at)
  );
}

function parseRecurringErrors(value: string | undefined) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as string[];
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return value.trim() ? [value.trim()] : [];
  }
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 5);
}

function uniqueSuggestedTopics(topics: CalendarSuggestion[]) {
  const seen = new Set<string>();
  return topics.filter((topic) => {
    const key = topic.title.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 3);
}

function weightedScore(existing: number | undefined, current: number, previousWeight: number, totalWeight: number) {
  if (!previousWeight || !Number.isFinite(Number(existing))) return current;
  return Math.round(((Number(existing) * previousWeight + current) / totalWeight) * 10) / 10;
}

function shiftMonth(month: string, amount: number) {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function isDateKey(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T12:00:00Z`).getTime());
}

function dateNumber(value: string | undefined) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function shortText(value: string, maxLength: number) {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function formatDateLabel(date: string, locale = "pt-BR") {
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "long", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`)
  );
}
