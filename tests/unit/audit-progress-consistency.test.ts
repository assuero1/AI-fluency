import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  records: {} as Record<string, Array<{ id: string; fields: Record<string, unknown> }>>,
  getSessionUser: vi.fn(),
  getActiveLanguageProfile: vi.fn(),
  getLanguageRequest: vi.fn(),
  assertOriginalContentCompatibility: vi.fn(),
  syncStreakForUser: vi.fn(),
  listRecordsWhereAll: vi.fn(async (table: string) => mocks.records[table] ?? [])
}));

vi.mock("@/lib/supabase/client", () => ({
  getTeableClient: () => ({ listRecordsWhereAll: mocks.listRecordsWhereAll })
}));
vi.mock("@/lib/learning/profile", () => ({
  getSessionUser: mocks.getSessionUser,
  getActiveLanguageProfile: mocks.getActiveLanguageProfile
}));
vi.mock("@/lib/learning/language-context", () => ({
  getLanguageRequest: mocks.getLanguageRequest,
  assertOriginalContentCompatibility: mocks.assertOriginalContentCompatibility,
  getRequestLanguageContext: vi.fn()
}));
vi.mock("@/lib/learning/streak", () => ({ syncStreakForUser: mocks.syncStreakForUser }));
vi.mock("@/lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("@/lib/learning/conversations", () => ({ startConversation: vi.fn() }));

import { getProgressData } from "@/lib/learning/progress";

const NOW = new Date("2026-10-15T01:30:00.000Z");
const user = {
  id: "user-1",
  fields: { native_language_code: "pt-BR", timezone: "America/Sao_Paulo", xp_total: 0 }
};
const profile = {
  id: "profile-1",
  fields: { language_code: "en", language_name: "English", level: "Iniciante" }
};

function record(id: string, fields: Record<string, unknown>) {
  return { id, fields };
}

function resetRecords() {
  mocks.records = {
    conversations: [],
    corrections: [],
    words: [],
    dailyFeedbacks: [],
    practiceSessions: []
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetRecords();
  mocks.getSessionUser.mockResolvedValue(user);
  mocks.getActiveLanguageProfile.mockResolvedValue(profile);
  mocks.getLanguageRequest.mockResolvedValue({});
  mocks.assertOriginalContentCompatibility.mockReset();
  mocks.syncStreakForUser.mockResolvedValue({ streak: 0, practicedToday: false, milestone: null });
  mocks.listRecordsWhereAll.mockClear();
});

afterEach(() => vi.useRealTimers());

describe("progress metrics against the activity ledger", () => {
  it("reconciles progress metrics with one manually specified ledger", async () => {
    mocks.records.conversations = [record("conversation-1", {
      status: "completed",
      started_at: "2026-10-15T00:00:00.000Z",
      ended_at: "2026-10-15T00:15:00.000Z"
    })];
    mocks.records.dailyFeedbacks = [record("feedback-1", {
      date: "2026-10-14",
      correction_score: 8,
      fluency_score: 6,
      strengths: "",
      native_language_code: "pt-BR"
    })];
    mocks.records.words = [
      record("word-review", { display_text: "review", lemma: "review", first_used_at: "2026-10-14T18:00:00.000Z", total_uses: 1, review_state: "review" }),
      record("word-difficult", { display_text: "difficult", lemma: "difficult", first_used_at: "2026-10-14T19:00:00.000Z", total_uses: 1, review_state: "difficult" })
    ];
    mocks.records.practiceSessions = [record("flashcards-1", {
      type: "flashcards",
      status: "completed",
      started_at: "2026-10-15T00:20:00.000Z",
      ended_at: "2026-10-15T00:22:00.000Z",
      duration_seconds: 120,
      selected_word_count: 2,
      focus: JSON.stringify({ result: { recoveredCards: 1 } })
    })];

    const progress = await getProgressData("pt-BR");

    // Ledger esperado: score 8, 1 conversa, 2 palavras em flashcards/120s,
    // 1 palavra em revisão, 1 difícil e 1 recuperada.
    expect(progress.metrics.correctionScore).toBe(8);
    expect(progress.profile.monthlyConversations).toBe(1);
    expect(progress.metrics.flashcardWords).toBe(2);
    expect(progress.metrics.flashcardMinutes).toBe(2);
    expect(progress.metrics.consolidatedWords).toBe(1);
    expect(progress.metrics.difficultWords).toBe(1);
    expect(progress.metrics.recoveredWords).toBe(1);
  });

  it("marks a new-words-only practice day active in the progress activity chart", async () => {
    mocks.records.practiceSessions = [record("new-words-1", {
      type: "new_words",
      status: "completed",
      started_at: "2026-10-15T00:25:00.000Z",
      ended_at: "2026-10-15T00:30:00.000Z"
    })];
    mocks.syncStreakForUser.mockResolvedValue({ streak: 1, practicedToday: true, milestone: null });

    const progress = await getProgressData("pt-BR");

    expect(progress.streak).toBe(1);
    expect(progress.activityDays.find((day) => day.date === "2026-10-14")?.active).toBe(true);
  });

  it("places a first-use instant on the São Paulo local day in the current weekly bucket", async () => {
    mocks.records.words = [record("word-local-day", {
      display_text: "night",
      lemma: "night",
      first_used_at: "2026-10-15T01:00:00.000Z",
      total_uses: 1,
      review_state: "new"
    })];

    const progress = await getProgressData("pt-BR");

    expect(progress.charts.weeklyWords.at(-1)?.value).toBe(1);
  });

  it("keeps a first use from the morning of the oldest included local day in the latest bucket", async () => {
    mocks.records.words = [record("word-oldest-included-local-day", {
      display_text: "morning",
      lemma: "morning",
      first_used_at: "2026-10-08T04:00:00.000Z", // 01:00 on Oct 8 in São Paulo
      total_uses: 1,
      review_state: "new"
    })];

    const progress = await getProgressData("pt-BR");

    expect(progress.charts.weeklyWords.at(-1)?.value).toBe(1);
  });

  it("excludes a first use just before the 56-day local-date window", async () => {
    mocks.records.words = [record("word-before-local-window", {
      display_text: "yesterday",
      lemma: "yesterday",
      first_used_at: "2026-08-20T02:59:00.000Z", // 23:59 on Aug 19 in São Paulo
      total_uses: 1,
      review_state: "new"
    })];

    const progress = await getProgressData("pt-BR");

    expect(progress.charts.weeklyWords.reduce((total, bucket) => total + bucket.value, 0)).toBe(0);
  });
});
