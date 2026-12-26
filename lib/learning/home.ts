import { translateUi, interfaceLocaleFor, normalizeNativeLanguage, type InterfaceLocale, type NativeLanguageCode, type UiMessageKey } from "@talkito/contracts";
import { getLanguageRequest, assertOriginalContentCompatibility } from './language-context';
import { getConnectionStatus } from "@/lib/settings/status";
import { getTeableClient, TeableRecord } from "@/lib/supabase/client";
import { getActiveLanguageProfile, getDailyNewCardsQuota, getSessionUser } from "./profile";
import type { ConversationFields } from "./conversations";
import { getPracticeActivity } from "./practice-activity";
import { summarizeDailyQueue, type DailyQueueSessionFields } from "./daily-queue";
import { dateKeyInTimeZone, resolveTimeZone } from "./tz";
import { computeDailyGoalProgress, normalizeDailyGoalMinutes } from "./daily-goal";
import { buildDailyQuests, summarizeDayPractice, toQuestInputs } from "./quests";
import { syncStreakForUser } from "./streak";
import { acknowledgedMilestonesForProfile, nextUnacknowledgedStreakMilestone } from "./streak-milestone-ack";
import { isHuntWordEligible } from "./word-hunting";

export type TopicFields = {
  native_language_code?: import("@talkito/contracts").NativeLanguageCode;
  Name?: string;
  user_id: string;
  language_profile_id: string;
  title: string;
  source: string;
  reason: string;
  related_feedback_id: string;
  related_words: string;
  difficulty: string;
  created_at: string;
};

export type DailyFeedbackFields = {
  native_language_code?: import("@talkito/contracts").NativeLanguageCode;
  content_language_snapshots?: string;
  user_id: string;
  language_profile_id: string;
  date: string;
  strengths: string;
  weaknesses: string;
  recommended_focus: string;
  recurring_errors: string;
  new_words_count: number;
  correction_score: number;
  fluency_score: number;
  suggested_topics: string;
  created_at: string;
};

export type WordFields = {
  user_id: string;
  language_profile_id: string;
  lemma: string;
  display_text: string;
  translation: string;
  part_of_speech: string;
  familiarity_score: number;
  total_uses: number;
  last_used_at: string;
  first_used_at: string;
  review_due_at: string;
  last_reviewed_at?: string;
  review_state?: string;
  leech_flagged_at?: string;
  lapse_count?: number;
};

export type HomeSuggestion = {
  nativeLanguageCode?: NativeLanguageCode;
  id?: string;
  title: string;
  meta: string;
  badge: string;
  tone: "primary" | "warning" | "info";
  source: string;
  reason: string;
};

export async function getHomeData() {
  const client = getTeableClient();
  const user = await getSessionUser();
  const uiLocale = interfaceLocaleFor(normalizeNativeLanguage(user.fields.native_language_code));
  const timeZone = resolveTimeZone(user.fields.timezone);
  const profile = await getActiveLanguageProfile(user);

  const scopeFilters = profile
    ? [
        { field: "user_id", value: user.id },
        { field: "language_profile_id", value: profile.id }
      ]
    : null;
  const [topics, feedbacks, words, conversations, sessions, milestoneEvents] = scopeFilters
    ? await Promise.all([
        client.listRecordsWhereAll<TopicFields>("topics", scopeFilters),
        client.listRecordsWhereAll<DailyFeedbackFields>("dailyFeedbacks", scopeFilters),
        client.listRecordsWhereAll<WordFields>("words", scopeFilters),
        client.listRecordsWhereAll<ConversationFields>("conversations", scopeFilters),
        client.listRecordsWhereAll<DailyQueueSessionFields & { ended_at?: string }>("practiceSessions", scopeFilters),
        client.listRecordsWhereAll<{ event_name?: string; payload?: unknown }>("appEvents", [{ field: "user_id", value: user.id }])
      ])
    : [[], [], [], [], [], []];

  const request = await getLanguageRequest();
  for (const topic of topics) assertOriginalContentCompatibility(request, topic.fields.native_language_code);
  for (const feedback of feedbacks) assertOriginalContentCompatibility(request, feedback.fields.native_language_code);
  const profileTopics = topics;
  const profileFeedbacks = feedbacks;
  const profileWords = words;
  const recentFeedback = [...profileFeedbacks].sort((a, b) => dateValue(b.fields.date || b.fields.created_at) - dateValue(a.fields.date || a.fields.created_at))[0] ?? null;
  const topWord = [...profileWords].sort((a, b) => dateValue(b.fields.last_used_at) - dateValue(a.fields.last_used_at))[0];
  const weeklyNewWords = profileWords.filter((word) => isWithinDays(word.fields.first_used_at, 7)).length;
  // Fonte única da streak (3 modalidades, persistida) para todas as telas.
  const [practiceStreak, dailyQueue] = await Promise.all([
    syncStreakForUser(user.id, { timeZone }),
    profile
      ? summarizeDailyQueue(profileWords, sessions, { userId: user.id, profileId: profile.id }, { quota: getDailyNewCardsQuota(user), timeZone })
      : Promise.resolve(null)
  ]);
  const practice = getPracticeActivity(
    [...conversations
      .filter((conversation) => conversation.fields.status === "completed")
      .map((conversation) => conversation.fields.ended_at || conversation.fields.started_at),
      ...sessions.filter((session) => session.fields.status === 'completed' && ['flashcards', 'new_words'].includes(session.fields.type ?? ''))
        .map((session) => session.fields.ended_at || session.fields.started_at)],
    { timeZone }
  );
  const acknowledgedMilestones = acknowledgedMilestonesForProfile(
    milestoneEvents.map((event) => event.fields),
    profile?.id ?? "",
  );
  const milestoneToCelebrate = nextUnacknowledgedStreakMilestone(practiceStreak.streak, acknowledgedMilestones);

  // Meta diária + missões avaliadas sobre o MESMO snapshot dos hooks de XP.
  const daySummary = summarizeDayPractice({
    userId: user.id,
    profileId: profile?.id ?? "",
    timeZone,
    quota: getDailyNewCardsQuota(user),
    conversations,
    sessions,
    words: profileWords
  });
  const todayGoal = computeDailyGoalProgress({
    goalMinutes: normalizeDailyGoalMinutes(user.fields.daily_goal_minutes),
    conversationSeconds: daySummary.conversationSecondsToday,
    flashcardSeconds: daySummary.flashcardSecondsToday,
    newWordsSeconds: daySummary.newWordsSecondsToday
  });
  const quests = buildDailyQuests(toQuestInputs(daySummary, user.id), uiLocale);
  const weekConversations = conversations.filter(
    (conversation) => conversation.fields.status === "completed" && isWithinDays(conversation.fields.ended_at || conversation.fields.started_at, 7)
  ).length;
  const weekConversationGoal = Math.max(1, Number(profile?.fields.weekly_conversation_goal ?? 7));

  return {
    user: {
      id: user.id,
      name: user.fields.Name ?? user.fields.name ?? ""
    },
    profile: profile
      ? {
          id: profile.id,
          languageCode: profile.fields.language_code,
          languageName: profile.fields.language_name,
          level: profile.fields.level,
          learningGoal: profile.fields.learning_goal,
          correctionStyle: profile.fields.correction_style,
          calendarMemoryEnabled: Boolean(profile.fields.calendar_memory_enabled),
          weeklyWordGoal: profile.fields.weekly_word_goal
        }
      : null,
    suggestions: buildSuggestions(profileTopics, profile?.fields.calendar_memory_enabled ? recentFeedback : null, profileWords, dailyQueue, uiLocale),
    feedback: {
      hasFeedback: Boolean(recentFeedback),
      correctionScore: Number(recentFeedback?.fields.correction_score ?? 0),
      recurringErrors: parseCount(recentFeedback?.fields.recurring_errors) ?? 0,
      newWords: Number(recentFeedback?.fields.new_words_count ?? 0),
      nativeLanguageCode: recentFeedback?.fields.native_language_code ?? "pt-BR",
      recentFocus: recentFeedback?.fields.recommended_focus ?? ""
    },
    words: {
      vocabularyCount: profileWords.length,
      totalUsed: profileWords.reduce((sum, word) => sum + Number(word.fields.total_uses ?? 0), 0),
      availablePracticeWords: countAvailablePracticeWords(profileWords),
      weeklyNew: weeklyNewWords,
      mostRecent: topWord
        ? {
            displayText: topWord.fields.display_text || topWord.fields.lemma || "",
            totalUses: Number(topWord.fields.total_uses ?? 0),
            goal: profile?.fields.weekly_word_goal ?? 500
        }
        : null
    },
    practice: {
      streak: practiceStreak.streak,
      practicedToday: practiceStreak.practicedToday,
      activityDays: practice.activityDays,
      milestoneDay: dateKeyInTimeZone(new Date(), timeZone),
      milestoneToCelebrate
    },
    today: {
      goalMinutes: todayGoal.goalMinutes,
      minutesToday: todayGoal.minutesToday,
      percent: todayGoal.percent,
      complete: todayGoal.complete,
      weekConversations,
      weekConversationGoal,
      reviewQueueCount: dailyQueue ? dailyQueue.dueCount + dailyQueue.newCount : 0,
      trail: {
        newWordsDone: daySummary.newWordsToday > 0,
        conversationDone: daySummary.conversationsToday > 0,
        reviewDone: daySummary.flashcardSessionsToday > 0
      }
    },
    quests,
    completedConversations: conversations.filter((conversation) => conversation.fields.status === "completed").length,
    readiness: await getConnectionStatus()
  };
}

export function countAvailablePracticeWords(words: Array<TeableRecord<WordFields>>) {
  return words.filter((word) => isHuntWordEligible(word.fields, true)).length;
}

export function buildSuggestions(
  topics: TeableRecord<TopicFields>[],
  feedback: TeableRecord<DailyFeedbackFields> | null,
  words: TeableRecord<WordFields>[],
  dailyQueue?: { dueCount: number; newCount: number } | null,
  locale: InterfaceLocale = "pt-BR"
) {
  const saved = [...topics].sort((a, b) => dateValue(b.fields.created_at) - dateValue(a.fields.created_at)).map<HomeSuggestion>((topic, index) => ({
    id: topic.id,
    nativeLanguageCode: topic.fields.native_language_code ?? "pt-BR",
    title: topic.fields.title || topic.fields.Name || translateUi(locale, "server.home.freeConversation"),
    meta: topic.fields.reason || translateUi(locale, "server.home.savedTopic"),
    badge: sourceLabel(topic.fields.source, locale),
    tone: index === 1 ? "warning" : index === 2 ? "info" : "primary",
    source: topic.fields.source || "ai_suggestion",
    reason: topic.fields.reason || ""
  }));
  const feedbackSuggestions = feedback
    ? parseSuggestedTopics(feedback.fields.suggested_topics, locale).map<HomeSuggestion>((item) => ({
        nativeLanguageCode: feedback.fields.native_language_code ?? "pt-BR",
        title: item.title,
        meta: item.reason,
        badge: translateUi(locale, "server.home.calendar"),
        tone: "primary",
        source: "calendar_based",
        reason: item.reason
      }))
    : [];
  const dueWords = words
    .filter((word) => Boolean(word.fields.review_due_at) && dateValue(word.fields.review_due_at) <= Date.now())
    .sort((a, b) => dateValue(a.fields.review_due_at) - dateValue(b.fields.review_due_at))
    .slice(0, 3)
    .map((word) => word.fields.display_text || word.fields.lemma)
    .filter(Boolean);
  const wordSuggestion: HomeSuggestion[] = dueWords.length
    ? [{
        title: translateUi(locale, "server.home.review", { words: dueWords.join(", ") }),
        meta: dailyQueue && dailyQueue.dueCount + dailyQueue.newCount > 0
          ? translateUi(locale, "server.home.queue", { due: String(dailyQueue.dueCount), new: String(dailyQueue.newCount) })
          : translateUi(locale, "server.home.pendingWords"),
        badge: translateUi(locale, "server.home.weakWords"),
        tone: "warning",
        source: "weak_words",
        reason: translateUi(locale, "server.home.useContext", { words: dueWords.join(", ") })
      }]
    : [];

  return uniqueSuggestions([...feedbackSuggestions, ...wordSuggestion, ...saved]).slice(0, 3);
}

function isWithinDays(value: string | undefined, days: number) {
  if (!value) return false;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return false;
  return Date.now() - time <= days * 24 * 60 * 60 * 1000;
}

function parseCount(value: string | undefined) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return value.trim() ? 1 : null;
  }
}

function parseSuggestedTopics(value: string | undefined, locale: InterfaceLocale = "pt-BR") {
  if (!value) return [] as Array<{ title: string; reason: string }>;
  try {
    const parsed = JSON.parse(value) as Array<{ title?: string; reason?: string }>;
    return Array.isArray(parsed)
      ? parsed.filter((item) => item.title?.trim()).map((item) => ({ title: item.title!.trim(), reason: item.reason?.trim() || translateUi(locale, "server.home.feedbackSuggestion") }))
      : [];
  } catch {
    return [];
  }
}

function sourceLabel(source: string | undefined, locale: InterfaceLocale) {
  const labels: Record<string, UiMessageKey> = {
    calendar_based: 'server.home.calendar', weak_words: 'server.home.weakWords',
    recurring_error: 'server.home.recurringError', user_custom: 'server.home.yourTopic', ai_suggestion: 'server.home.ai',
  };
  return translateUi(locale, labels[source ?? ''] ?? 'server.home.suggestion');
}

function uniqueSuggestions(suggestions: HomeSuggestion[]) {
  const seen = new Set<string>();
  return suggestions.filter((suggestion) => {
    const key = suggestion.title.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dateValue(value: string | undefined) {
  if (!value) return 0;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}
