import { translateUi, interfaceLocaleFor, normalizeNativeLanguage, type NativeLanguageCode, type InterfaceLocale } from "@talkito/contracts";
import { getLanguageRequest, getRequestLanguageContext, assertOriginalContentCompatibility } from './language-context';
import { createTopic } from "./topics";
import { startConversation } from "./conversations";
import type { ConversationFields, CorrectionFields, WordFields } from "./conversations";
import type { DailyFeedbackFields } from "./home";
import { getActiveLanguageProfile, getSessionUser } from "./profile";
import { getTeableClient, TeableRecord } from "@/lib/supabase/client";
import { getPracticeActivity } from "./practice-activity";
import type { PracticeSessionFields } from "./flashcards";
import { dateKeyInTimeZone, dayKeyFromDateColumn, resolveTimeZone } from "./tz";
import { syncStreakForUser } from "./streak";
import { computeLevelProgress } from "./level";

type ProgressError = {
  type: string;
  count: number;
  example?: {
    original: string;
    corrected: string;
  };
};

type ProgressStrength = {
  nativeLanguageCode?: NativeLanguageCode;
  title: string;
  meta: string;
  tone: "primary" | "info" | "warning";
};

export async function getProgressData(presentationLocale?: InterfaceLocale) {
  const client = getTeableClient();
  const user = await getSessionUser();
  const locale = presentationLocale ?? interfaceLocaleFor(normalizeNativeLanguage(user.fields.native_language_code));
  const timeZone = resolveTimeZone(user.fields.timezone);
  const profile = await getActiveLanguageProfile(user);
  const scopeFilters = profile
    ? [
        { field: "user_id", value: user.id },
        { field: "language_profile_id", value: profile.id }
      ]
    : null;
  const [conversations, corrections, words, feedbacks, practiceSessions] = scopeFilters
    ? await Promise.all([
        client.listRecordsWhereAll<ConversationFields>("conversations", scopeFilters),
        client.listRecordsWhereAll<CorrectionFields>("corrections", [{ field: "user_id", value: user.id }]),
        client.listRecordsWhereAll<WordFields>("words", scopeFilters),
        client.listRecordsWhereAll<DailyFeedbackFields>("dailyFeedbacks", scopeFilters),
        client.listRecordsWhereAll<PracticeSessionFields>("practiceSessions", scopeFilters)
      ])
    : [[], [], [], [], []];
  const request = await getLanguageRequest();
  for (const feedback of feedbacks) assertOriginalContentCompatibility(request, feedback.fields.native_language_code);
  for (const conversation of conversations) assertOriginalContentCompatibility(request, conversation.fields.native_language_code);
  const scopedConversations = conversations;
  const completedConversations = scopedConversations.filter((conversation) => conversation.fields.status === "completed");
  const scopedWords = words.filter(
    (word) => Boolean(word.fields.display_text?.trim() || word.fields.lemma?.trim())
  );
  const scopedFeedbacks = feedbacks.sort(sortByFeedbackDate);
  const conversationIds = new Set(scopedConversations.map((conversation) => conversation.id));
  const scopedCorrections = corrections.filter((correction) => conversationIds.has(correction.fields.conversation_id));
  const now = new Date();
  const currentMonth = monthKey(now, timeZone);
  const previousMonth = shiftMonth(currentMonth, -1, timeZone);
  const currentMonthFeedbacks = scopedFeedbacks.filter((feedback) => dayKeyFromDateColumn(feedback.fields.date, timeZone).startsWith(currentMonth));
  const previousMonthFeedbacks = scopedFeedbacks.filter((feedback) => dayKeyFromDateColumn(feedback.fields.date, timeZone).startsWith(previousMonth));
  const currentFluency = average(currentMonthFeedbacks.map((feedback) => Number(feedback.fields.fluency_score ?? 0)));
  const previousFluency = average(previousMonthFeedbacks.map((feedback) => Number(feedback.fields.fluency_score ?? 0)));
  const fluencyChange = currentFluency > 0 && previousFluency > 0 ? Math.round(((currentFluency - previousFluency) / previousFluency) * 100) : null;
  const newWordsMonth = scopedWords.filter((word) => dateKey(word.fields.first_used_at, timeZone).startsWith(currentMonth)).length;
  const monthlyConversations = completedConversations.filter((conversation) =>
    dateKey(conversation.fields.ended_at || conversation.fields.started_at, timeZone).startsWith(currentMonth)
  );
  const completedFlashcards = practiceSessions.filter((session) => session.fields.type === "flashcards" && session.fields.status === "completed");
  const flashcardSeconds = completedFlashcards.reduce((sum, session) => sum + Number(session.fields.duration_seconds ?? 0), 0);
  const flashcardWords = completedFlashcards.reduce((sum, session) => sum + Number(session.fields.selected_word_count ?? 0), 0);
  const recoveredWords = completedFlashcards.reduce((sum, session) => {
    const focus = parseSessionFocus(session.fields.focus);
    return sum + Number(focus.result?.recoveredCards ?? 0);
  }, 0);
  const errors = buildRecurringErrors(scopedCorrections, scopedConversations, now);
  const latestFeedback = scopedFeedbacks[0] ?? null;
  // Mesma fonte única da Home: streak persistida (3 modalidades).
  const practiceStreak = await syncStreakForUser(user.id, { now, timeZone });
  const practice = getPracticeActivity(
    [...completedConversations.map((conversation) => conversation.fields.ended_at || conversation.fields.started_at),
      ...practiceSessions.filter((session) => session.fields.status === 'completed' && ['flashcards', 'new_words'].includes(session.fields.type))
        .map((session) => session.fields.ended_at || session.fields.started_at)],
    { now, timeZone }
  );
  const strengths = buildStrengths({
    completedCount: completedConversations.length,
    totalWordUses: scopedWords.reduce((sum, word) => sum + Number(word.fields.total_uses ?? 0), 0),
    fluency: currentFluency || Number(latestFeedback?.fields.fluency_score ?? 0),
    latestStrength: latestFeedback?.fields.strengths,
    latestStrengthNativeLanguage: latestFeedback?.fields.native_language_code ?? "pt-BR"
  }, locale);
  const focus = buildWeeklyFocus(errors, latestFeedback, newWordsMonth, locale);

  return {
    profile: {
      languageCode: profile?.fields.language_code,
      languageName: profile?.fields.language_name ?? translateUi(locale, "wu.profile.activeLanguage"),
      level: profile?.fields.level ?? translateUi(locale, "server.progress.levelNotSet"),
      levelDetail: computeLevelProgress({
        level: profile?.fields.level ?? "",
        wordsConsolidated: scopedWords.filter((word) => word.fields.review_state === "review").length,
        avgFluency: (currentFluency || Number(latestFeedback?.fields.fluency_score ?? 0)) || null,
        xpTotal: Number(user.fields.xp_total ?? 0),
        locale
      }),
      xpTotal: Number(user.fields.xp_total ?? 0),
      monthlyFluency: currentFluency || Number(latestFeedback?.fields.fluency_score ?? 0),
      fluencyChange,
      monthlyConversations: monthlyConversations.length
    },
    metrics: {
      correctionScore: average(currentMonthFeedbacks.map((feedback) => Number(feedback.fields.correction_score ?? 0))) || Number(latestFeedback?.fields.correction_score ?? 0),
      recurringErrors: errors.length,
      newWordsMonth,
      completedConversations: completedConversations.length,
      flashcardWords,
      flashcardMinutes: Math.round(flashcardSeconds / 60),
      consolidatedWords: scopedWords.filter((word) => word.fields.review_state === "review").length,
      difficultWords: scopedWords.filter((word) => word.fields.review_state === "difficult").length,
      recoveredWords
    },
    strengths,
    focus,
    errors,
    streak: practiceStreak.streak,
    activityDays: practice.activityDays,
    charts: {
      fluency: scopedFeedbacks
        .map((feedback) => ({ date: dayKeyFromDateColumn(feedback.fields.date, timeZone), value: Number(feedback.fields.fluency_score ?? 0) }))
        .filter((point) => point.value > 0 && point.date)
        .slice(0, 30)
        .reverse(),
      weeklyWords: buildWeeklyWords(scopedWords, timeZone, now, locale)
    }
  };
}

function parseSessionFocus(value: string | undefined) { try { return JSON.parse(value || "{}") as { result?: { recoveredCards?: number } }; } catch { return {}; } }

export async function startProgressFocusPractice() {
  const user = await getSessionUser();
  const profile = await getActiveLanguageProfile(user);
  const locale = profile ? interfaceLocaleFor((await getRequestLanguageContext(user.fields, profile.fields)).nativeLanguageCode) : "pt-BR";
  const progress = await getProgressData(locale);
  const title = translateUi(locale, "server.progress.weeklyFocus", { focus: progress.focus.title });
  const reason = [
    translateUi(locale, "server.progress.learningFocus", { focus: progress.focus.title }),
    progress.focus.reason,
    translateUi(locale, "server.progress.focusInstruction")
  ].join(" ");
  const created = await createTopic({
    title,
    source: "recurring_error",
    reason,
    difficulty: undefined
  });
  const result = await startConversation({
    topicId: created.topic.id,
    title,
    mode: "custom_topic",
    source: "recurring_error",
    reason
  });

  await getTeableClient().createEvent(created.user.id, "progress_focus_practice_started", {
    conversation_id: result.conversation.id,
    topic_id: created.topic.id,
    focus: progress.focus.title,
    source: progress.focus.source
  });

  return result;
}

function buildRecurringErrors(
  corrections: TeableRecord<CorrectionFields>[],
  conversations: TeableRecord<ConversationFields>[],
  now: Date
): ProgressError[] {
  const recentBoundary = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const recent = corrections.filter((correction) => {
    const conversation = conversations.find((item) => item.id === correction.fields.conversation_id);
    const timestamp = dateNumber(correction.fields.created_at || conversation?.fields.ended_at || conversation?.fields.started_at);
    return timestamp >= recentBoundary;
  });
  const grouped = new Map<string, TeableRecord<CorrectionFields>[]>();
  for (const correction of recent) {
    const type = correction.fields.error_type || "grammar";
    grouped.set(type, [...(grouped.get(type) ?? []), correction]);
  }

  return [...grouped.entries()]
    .map(([type, records]) => {
      const latest = [...records].sort((a, b) => dateNumber(b.fields.created_at) - dateNumber(a.fields.created_at))[0];
      return {
        type,
        count: records.length,
        example: latest
          ? {
              original: latest.fields.original_text,
              corrected: latest.fields.corrected_text
            }
          : undefined
      };
    })
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

function buildStrengths(input: {
  completedCount: number;
  totalWordUses: number;
  fluency: number;
  latestStrength?: string;
  latestStrengthNativeLanguage?: NativeLanguageCode;
}, locale: InterfaceLocale = "pt-BR"): ProgressStrength[] {
  const strengths: ProgressStrength[] = [];
  if (input.completedCount > 0) {
    strengths.push({
      title: translateUi(locale, "server.progress.consistency"),
      meta: translateUi(locale, "server.progress.conversations", { count: input.completedCount }),
      tone: "primary"
    });
  }
  if (input.totalWordUses > 0) {
    strengths.push({
      title: translateUi(locale, "server.progress.vocabulary"),
      meta: translateUi(locale, "server.progress.wordUses", { count: input.totalWordUses }),
      tone: "info"
    });
  }
  if (input.fluency >= 7) {
    strengths.push({
      title: translateUi(locale, "server.progress.fluency"),
      nativeLanguageCode: input.latestStrength ? input.latestStrengthNativeLanguage : undefined,
      meta: input.latestStrength || translateUi(locale, "server.progress.fluencyScore", { score: String(input.fluency) }),
      tone: "warning"
    });
  }
  return strengths.length
    ? strengths.slice(0, 3)
    : [{ title: translateUi(locale, "server.progress.firstEvidence"), meta: translateUi(locale, "server.progress.firstDescription"), tone: "primary" }];
}

function buildWeeklyFocus(errors: ProgressError[], feedback: TeableRecord<DailyFeedbackFields> | null, newWordsMonth: number, locale: InterfaceLocale = "pt-BR") {
  const mainError = errors[0];
  if (mainError) {
    const example = mainError.example?.original && mainError.example.corrected
      ? translateUi(locale, "server.progress.recentExample", { original: mainError.example.original, corrected: mainError.example.corrected })
      : "";
    return {
      title: translateUi(locale, "server.progress.errorContext", { error: errorLabel(mainError.type, locale) }),
      detail: translateUi(locale, "server.progress.corrections", { count: mainError.count }),
      reason: translateUi(locale, "server.progress.errorPractice", { error: errorLabel(mainError.type, locale).toLocaleLowerCase(locale), example }),
      source: "recurring_error"
    };
  }
  if (feedback?.fields.recommended_focus) {
    return {
      nativeLanguageCode: feedback.fields.native_language_code ?? "pt-BR",
      title: shortText(feedback.fields.recommended_focus, 58),
      detail: translateUi(locale, "server.progress.feedbackFocus"),
      reason: feedback.fields.recommended_focus,
      source: "daily_feedback"
    };
  }
  return {
    title: translateUi(locale, "server.progress.recentVocabulary"),
    detail: translateUi(locale, "server.progress.newWords", { count: newWordsMonth }),
    reason: translateUi(locale, "server.progress.vocabularyReason"),
    source: "vocabulary"
  };
}

function average(values: number[]) {
  const valid = values.filter((value) => Number.isFinite(value) && value > 0);
  if (!valid.length) return 0;
  return Math.round((valid.reduce((sum, value) => sum + value, 0) / valid.length) * 10) / 10;
}

// Palavras novas por semana: 8 baldes de 7 dias terminando hoje (fuso local).
function buildWeeklyWords(words: TeableRecord<WordFields>[], timeZone: string, now: Date, locale: InterfaceLocale = "pt-BR") {
  const today = new Date(`${dateKeyInTimeZone(now, timeZone)}T12:00:00Z`);
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const end = new Date(today);
    end.setUTCDate(end.getUTCDate() - index * 7);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 6);
    return {
      label: new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", timeZone: "UTC" }).format(start),
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
      value: 0
    };
  }).reverse();
  for (const word of words) {
    if (!word.fields.first_used_at) continue;
    const timestamp = new Date(word.fields.first_used_at);
    if (Number.isNaN(timestamp.getTime())) continue;
    const day = dateKeyInTimeZone(timestamp, timeZone);
    const week = weeks.find((candidate) => day >= candidate.start && day <= candidate.end);
    if (week) week.value += 1;
  }
  return weeks.map(({ label, value }) => ({ label, value }));
}

function dateKey(value: string | undefined, timeZone: string) {
  if (!value) return "";
  // Chaves de dia passam direto (idempotência); timestamps viram dia local.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return dateKeyInTimeZone(new Date(value), timeZone);
}

function dateNumber(value: string | undefined) {
  if (!value) return 0;
  const valueAsDate = new Date(value).getTime();
  return Number.isNaN(valueAsDate) ? 0 : valueAsDate;
}

function sortByFeedbackDate(a: TeableRecord<DailyFeedbackFields>, b: TeableRecord<DailyFeedbackFields>) {
  return dateNumber(b.fields.date || b.fields.created_at) - dateNumber(a.fields.date || a.fields.created_at);
}

function monthKey(date: Date, timeZone: string) {
  return dateKeyInTimeZone(date, timeZone).slice(0, 7);
}

function shiftMonth(value: string, offset: number, _timeZone: string) {
  // Aritmética pura de mês em UTC: reconverter "primeiro dia do mês" pelo fuso
  // do usuário deslocava o mês anterior (2026-08-01T00:00Z = 31/07 em SP).
  void _timeZone;
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function errorLabel(type: string, locale: InterfaceLocale = 'pt-BR') {
 const labels = { grammar: 'server.progress.grammar', vocabulary: 'server.progress.vocabularyError', pronunciation: 'server.progress.pronunciation', tense: 'server.progress.tense', preposition: 'server.progress.preposition', word_order: 'server.progress.word_order', naturalness: 'server.progress.naturalness', spelling: 'server.progress.spelling' } as const;
 const key = labels[type as keyof typeof labels];
 return key ? translateUi(locale, key) : type;
}

function shortText(value: string, maxLength: number) {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}
