import { newSpellingCredit } from './new-word-metrics';
// Missões diárias: 3 por dia, determinísticas por usuário+data (mesma técnica
// de hash do interleave da fila do SRS), avaliadas a partir de dados que o app
// já grava — sem novo rastreamento. `xpAward` é pago por lib/learning/xp.ts.
import { getTeableClient, type TeableRecord } from "@/lib/supabase/client";
import { hashSeed } from "./spaced-repetition";
import { summarizeDailyQueue, type DailyQueueSessionFields, type DailyQueueWordFields } from "./daily-queue";
import { dateKeyInTimeZone } from "./tz";
import { translateUi, type InterfaceLocale, FLASHCARD_QUEST_CATALOG, FLASHCARD_QUESTS_PER_DAY } from "@talkito/contracts";

export type Quest = {
  key: string;
  title: string;
  target: number;
  progress: number;
  complete: boolean;
  xpAward: number;
};

export type DailyQuestInputs = {
  userId: string;
  dayStamp: string;
  conversationsToday: number;
  flashcardsToday: number;
  bestFlashcardScoreToday: number;
  newWordsToday: number;
  minutesToday: number;
  queueSessionCardCount: number;
};

type QuestDefinition = {
  key: string;
  title: string;
  target: number;
  xpAward: number;
  eligible: (input: DailyQuestInputs) => boolean;
  progress: (input: DailyQuestInputs) => number;
};

// Elegibilidade é CONSTANTE por dia: dependências de estado mutável do dia
// faziam o top-3 sortear de novo no meio do dia (missão em progresso sumia).
type QuestKey = typeof FLASHCARD_QUEST_CATALOG[number]["key"];
const questTitles: Record<QuestKey, string> = {
  finish_conversation: "Finalize 1 conversa", finish_training: "Conclua 1 treino de cards",
  sharp_training: "Tire 80%+ num treino", learn_words: "Aprenda 3 palavras novas",
  practice_minutes: "Pratique 15 minutos", clear_queue: "Zere a fila de revisão de hoje",
};
const questProgress: Record<QuestKey, (input: DailyQuestInputs) => number> = {
  finish_conversation: (input) => input.conversationsToday,
  finish_training: (input) => input.flashcardsToday,
  sharp_training: (input) => input.bestFlashcardScoreToday,
  learn_words: (input) => input.newWordsToday,
  practice_minutes: (input) => Math.min(input.minutesToday, 15),
  clear_queue: (input) => input.queueSessionCardCount === 0 && input.flashcardsToday > 0 ? 1 : 0,
};
const CATALOG: QuestDefinition[] = FLASHCARD_QUEST_CATALOG.map((definition) => ({
  ...definition, title: questTitles[definition.key], eligible: () => true, progress: questProgress[definition.key],
}));

const QUESTS_PER_DAY = FLASHCARD_QUESTS_PER_DAY;

// Snapshot do dia local de um aluno, a partir dos registros já carregados
// (conversas + practice_sessions). Usado pela Home e pelos hooks de XP.
export type DayPracticeSummary = {
  todayKey: string;
  conversationsToday: number;
  conversationSecondsToday: number;
  flashcardSecondsToday: number;
  newWordsSecondsToday: number;
  flashcardSessionsToday: number;
  newWordsToday: number;
  bestFlashcardScoreToday: number;
  minutesToday: number;
  queueSessionCardCount: number;
};

type DayConversationFields = { status?: string; ended_at?: string; started_at?: string; duration_seconds?: number };
type DaySessionFields = { status?: string; type?: string; ended_at?: string; started_at?: string; duration_seconds?: number; selected_word_count?: number; configuration_json?: string; focus?: string };

export function summarizeDayPractice(input: {
  userId: string;
  profileId: string;
  timeZone: string;
  quota: number;
  conversations: Array<TeableRecord<DayConversationFields>>;
  sessions: Array<TeableRecord<DaySessionFields>>;
  words: Array<TeableRecord<DailyQueueWordFields>>;
  now?: Date;
}): DayPracticeSummary {
  const now = input.now ?? new Date();
  const todayKey = dateKeyInTimeZone(now, input.timeZone);
  const localDayOf = (record: { fields: { ended_at?: string; started_at?: string } }) =>
    dateKeyInTimeZone(new Date(record.fields.ended_at || record.fields.started_at || ""), input.timeZone);

  const completedToday = input.conversations.filter(
    (conversation) => conversation.fields.status === "completed" && localDayOf(conversation) === todayKey
  );
  const sessionsToday = input.sessions.filter(
    (session) => session.fields.status === "completed" && localDayOf(session) === todayKey
  );
  const flashcardSessionsToday = sessionsToday.filter((session) => session.fields.type !== "new_words");
  const secondsOf = (records: Array<{ fields: { duration_seconds?: number } }>) =>
    records.reduce((sum, record) => sum + Math.max(0, Number(record.fields.duration_seconds ?? 0)), 0);
  const conversationSecondsToday = secondsOf(completedToday);
  const flashcardSecondsToday = secondsOf(flashcardSessionsToday);
  const newWordsSecondsToday = secondsOf(sessionsToday.filter((session) => session.fields.type === "new_words"));
  const bestFlashcardScoreToday = flashcardSessionsToday.reduce((best, session) => {
    try {
      const focus = JSON.parse(session.fields.focus || "{}") as { result?: { score?: number } };
      return Math.max(best, Math.round(Number(focus.result?.score ?? 0)));
    } catch {
      return best;
    }
  }, 0);
  const newWordsToday = sessionsToday
    .filter((session) => session.fields.type === "new_words")
    .reduce((sum, session) => sum + newSpellingCredit(session.fields), 0);
  const minutesToday = Math.round((conversationSecondsToday + flashcardSecondsToday + newWordsSecondsToday) / 60);
  const queue = summarizeDailyQueue(input.words, input.sessions as Array<TeableRecord<DailyQueueSessionFields>>, { userId: input.userId, profileId: input.profileId }, { quota: input.quota, timeZone: input.timeZone });

  return {
    todayKey,
    conversationsToday: completedToday.length,
    conversationSecondsToday,
    flashcardSecondsToday,
    newWordsSecondsToday,
    flashcardSessionsToday: flashcardSessionsToday.length,
    newWordsToday,
    bestFlashcardScoreToday,
    minutesToday,
    queueSessionCardCount: queue.sessionCardCount
  };
}

export function toQuestInputs(summary: DayPracticeSummary, userId: string): DailyQuestInputs {
  return {
    userId,
    dayStamp: summary.todayKey,
    conversationsToday: summary.conversationsToday,
    flashcardsToday: summary.flashcardSessionsToday,
    bestFlashcardScoreToday: summary.bestFlashcardScoreToday,
    newWordsToday: summary.newWordsToday,
    minutesToday: summary.minutesToday,
    queueSessionCardCount: summary.queueSessionCardCount
  };
}

// Para os hooks de XP (conversa/treino/palavras novas): busca o próprio
// snapshot do dia. Best-effort nos chamadores.
export async function collectQuestInputs(userId: string, profileId: string, timeZone: string, quota: number, now: Date = new Date()): Promise<DailyQuestInputs> {
  const client = getTeableClient();
  const scopeFilters = [
    { field: "user_id", value: userId },
    { field: "language_profile_id", value: profileId }
  ];
  const [conversations, sessions, words] = await Promise.all([
    client.listRecordsWhereAll<DayConversationFields>("conversations", scopeFilters, {
      columns: "id,status,ended_at,started_at,duration_seconds"
    }),
    client.listRecordsWhereAll<DaySessionFields>("practiceSessions", scopeFilters, {
      columns: "id,status,type,user_id,language_profile_id,ended_at,started_at,created_at,duration_seconds,selected_word_count,configuration_json,focus"
    }),
    client.listRecordsWhereAll<DailyQueueWordFields>("words", scopeFilters, {
      columns: "id,first_used_at,last_reviewed_at,review_due_at,review_state,leech_flagged_at,lapse_count"
    })
  ]);
  const summary = summarizeDayPractice({
    userId,
    profileId,
    timeZone,
    quota,
    conversations,
    sessions,
    words,
    now
  });
  return toQuestInputs(summary, userId);
}

export function buildDailyQuests(input: DailyQuestInputs, locale: InterfaceLocale = "pt-BR"): Quest[] {
  return CATALOG
    .filter((definition) => definition.eligible(input))
    .map((definition) => ({ definition, sort: hashSeed(`${input.userId}:${input.dayStamp}:${definition.key}`) }))
    .sort((a, b) => a.sort - b.sort)
    .slice(0, QUESTS_PER_DAY)
    .map(({ definition }) => {
      const progress = Math.min(definition.progress(input), definition.target);
      return {
        key: definition.key,
        title: translateUi(locale, `server.quest.${definition.key as QuestKey}`),
        target: definition.target,
        progress,
        complete: progress >= definition.target,
        xpAward: definition.xpAward
      };
    });
}
