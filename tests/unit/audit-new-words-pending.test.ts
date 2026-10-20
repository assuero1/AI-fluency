// tests/unit/new-words-complete.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { buildDailyQuests, client, collectQuestInputs, createChatCompletion, effectCounts, effectTimeline, events, previewAchievements } = vi.hoisted(() => ({
  createChatCompletion: vi.fn(),
  previewAchievements: vi.fn(async () => [{ key: "new_words_25", title: "25 palavras", description: "ok" }]),
  collectQuestInputs: vi.fn(async () => ({ dayStamp: "2026-09-12" })),
  buildDailyQuests: vi.fn(() => [{ key: "learn_words", complete: true, xpAward: 10 }]),
  effectCounts: { baseXp: 0, quests: 0, achievements: 0, completionEvent: 0, feedback: 0 },
  effectTimeline: [] as string[],
  events: [] as Array<{ userId: string; name: string; payload: Record<string, unknown> }>,
  client: {
    authenticatedUserId: "user-1",
    records: new Map<string, { id: string; fields: Record<string, unknown> }>(),
    ledgers: new Map<string, { userId: string; profileId: string; completionId: string; result: unknown; effectsPlan: Record<string, unknown>; state: "effects_pending" | "effects_completed" }>(),
    seq: 0,
    failFinalizeOnce: "" as "" | "crash_after_claim" | "after_base_xp" | "after_quests" | "after_achievements" | "after_feedback" | "completion_event",
    finalizeInFlight: null as Promise<void> | null,
    reset() {
      this.authenticatedUserId = "user-1"; this.records.clear(); this.ledgers.clear(); this.seq = 0; this.failFinalizeOnce = ""; this.finalizeInFlight = null;
      events.length = 0; effectTimeline.length = 0;
      Object.assign(effectCounts, { baseXp: 0, quests: 0, achievements: 0, completionEvent: 0, feedback: 0 });
    },
    seed(table: string, id: string, fields: Record<string, unknown>) {
      this.records.set(id, { id, fields });
    },
    byTable(table: string) {
      return [...this.records.values()].filter((record) => record.id.startsWith(`${table}-`));
    },
    async createRecord(table: string, fields: Record<string, unknown>) {
      const id = `${table}-${++this.seq}`;
      this.records.set(id, { id, fields });
      return { id, fields };
    },
    async updateRecord(_table: string, id: string, fields: Record<string, unknown>) {
      const record = this.records.get(id);
      if (!record) throw Object.assign(new Error("not found"), { status: 404 });
      Object.assign(record.fields, fields);
      return record;
    },
    async claimNewWordsCompletion(input: Record<string, unknown>) {
      const session = this.records.get(String(input.sessionId));
      if (!session) return { status: "not_found" };
      if (session.fields.user_id !== this.authenticatedUserId || session.fields.language_profile_id !== input.profileId || session.fields.type !== "new_words") {
        return { status: "not_found" };
      }
      const existing = this.ledgers.get(String(input.sessionId));
      if (existing) {
        return existing.completionId === input.clientCompletionId
          ? { status: existing.state, result: existing.result }
          : { status: "conflict" };
      }
      effectTimeline.push("claim");
      const focus = JSON.parse(String(session.fields.focus || "{}")) as Record<string, unknown>;
      this.ledgers.set(String(input.sessionId), {
        userId: this.authenticatedUserId, profileId: String(input.profileId), completionId: String(input.clientCompletionId),
        result: input.result, effectsPlan: input.effectsPlan as Record<string, unknown>, state: "effects_pending",
      });
      Object.assign(session.fields, {
        focus: JSON.stringify({ ...focus, completionId: input.clientCompletionId, result: input.result, expandedSenses: input.newSensesAdded, effectsState: "effects_pending" }),
        ended_at: input.endedAt,
        duration_seconds: input.durationSeconds,
        presentation_count: input.sentenceCount,
        correct_count: input.correctSentences,
        incorrect_count: Number(input.sentenceCount) - Number(input.correctSentences),
        score: input.score,
        updated_at: input.endedAt,
      });
      return { status: "effects_pending", result: input.result };
    },
    async completeNewWordsPracticeDurably(input: Record<string, unknown>) {
      const recordsBefore = structuredClone(this.records);
      const ledgersBefore = structuredClone(this.ledgers);
      const countsBefore = { ...effectCounts };
      const eventsBefore = events.length;
      try {
        const claim = await this.claimNewWordsCompletion(input);
        if (claim.status !== "effects_pending") return claim;
        return await this.finalizeNewWordsCompletionEffects(input);
      } catch (error) {
        this.records = recordsBefore;
        this.ledgers = ledgersBefore;
        Object.assign(effectCounts, countsBefore);
        events.length = eventsBefore;
        throw error;
      }
    },
    async finalizeNewWordsCompletionEffects(input: Record<string, unknown>) {
      const sessionId = String(input.sessionId);
      const ledger = this.ledgers.get(sessionId);
      if (!ledger || ledger.userId !== this.authenticatedUserId || ledger.profileId !== input.profileId) return { status: "not_found" };
      if (ledger.completionId !== input.clientCompletionId) return { status: "conflict" };
      if (ledger.state === "effects_completed") return { status: "effects_completed", result: ledger.result };
      if (this.finalizeInFlight) {
        await this.finalizeInFlight;
        return { status: ledger.state, result: ledger.result };
      }
      const operation = (async () => {
        effectTimeline.push("finalize");
        await Promise.resolve();
        const failure = this.failFinalizeOnce;
        this.failFinalizeOnce = "";
        if (failure) throw new Error(failure === "completion_event" ? "createEvent failed" : failure === "crash_after_claim" ? "simulated process crash after claim" : failure);

        // Simula uma única transação: nenhum contador é alterado antes de todos
        // os pontos de falha acima terem sido vencidos.
        effectCounts.baseXp += 1;
        effectCounts.quests += 1;
        effectCounts.achievements += 1;
        effectCounts.completionEvent += 1;
        effectCounts.feedback += 1;
        events.push({ userId: ledger.userId, name: "new_words_session_completed", payload: { completion_id: ledger.completionId } });
        const feedback = this.byTable("dailyFeedbacks").find((record) => record.fields.user_id === ledger.userId && record.fields.language_profile_id === ledger.profileId);
        const plan = ledger.effectsPlan.feedback as { wordCount?: number } | undefined;
        if (feedback) feedback.fields.new_words_count = Number(feedback.fields.new_words_count ?? 0) + Number(plan?.wordCount ?? 0);
        ledger.state = "effects_completed";
        const session = this.records.get(sessionId)!;
        const focus = JSON.parse(String(session.fields.focus || "{}")) as Record<string, unknown>;
        session.fields.focus = JSON.stringify({ ...focus, completed: true, effectsState: "effects_completed" });
        session.fields.status = "completed";
      })();
      this.finalizeInFlight = operation;
      try { await operation; } finally { if (this.finalizeInFlight === operation) this.finalizeInFlight = null; }
      return { status: ledger.state, result: ledger.result };
    },
    async listRecordsWhereAll(table: string, filters: Array<{ field: string; value: string }>) {
      return this.byTable(table).filter((record) => filters.every((filter) => record.fields[filter.field] === filter.value)) as never;
    },
    async listRecords(table: string) { return this.byTable(table) as never; },
    async getRecord(_table: string, id: string) {
      const record = this.records.get(id);
      if (!record) throw Object.assign(new Error("not found"), { status: 404 });
      return record;
    },
    async listRecordsWhere(table: string, field: string, value: string) {
      return this.byTable(table).filter((record) => record.fields[field] === value) as never;
    },
    async listRecordsWhereIn(table: string, field: string, values: string[]) {
      return this.byTable(table).filter((record) => values.includes(String(field === "id" ? record.id : record.fields[field]))) as never;
    },
    async createEvent(userId: string, name: string, payload: Record<string, unknown>) {
      events.push({ userId, name, payload });
    }
  }
}));

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/supabase/client", () => ({ getTeableClient: () => client, TeableRequestError: class extends Error { status = 409; } }));
vi.mock("../../lib/learning/achievements", () => ({
  previewAchievements,
}));
vi.mock("../../lib/learning/xp", () => ({
  XP_AMOUNTS: { new_words: 20, achievement: 25, quest: { base: 10 } },
}));
vi.mock("../../lib/learning/quests", () => ({ collectQuestInputs, buildDailyQuests }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: async () => ({ id: "user-1", fields: { timezone: "UTC" } }),
  getActiveLanguageProfile: async () => ({ id: "profile-1", fields: { language_code: "en", language_name: "Inglês", level: "Intermediário (B1)" } }),
  getDailyNewCardsQuota: () => 10,
}));

const NOW = new Date();
const startedAt = new Date(NOW.getTime() - 60_000).toISOString();

function seedCompletedSession() {
  client.seed("practiceSessions", "practiceSessions-1", {
    user_id: "user-1",
    language_profile_id: "profile-1",
    type: "new_words",
    focus: JSON.stringify({ count: 3, wordIds: ["words-1", "words-2"] }),
    status: "active",
    started_at: startedAt,
    created_at: startedAt
  });
  client.seed("flashcards", "flashcards-1", {
    user_id: "user-1",
    practice_session_id: "practiceSessions-1",
    card_type: "translation",
    initial_position: 0,
    sentence: "I eat bread",
    translation: "eu como pão"
  });
  client.seed("flashcards", "flashcards-2", {
    user_id: "user-1",
    practice_session_id: "practiceSessions-1",
    card_type: "translation",
    initial_position: 1,
    sentence: "bread is good",
    translation: "pão é bom"
  });
  client.seed("flashcardAttempts", "flashcardAttempts-1", {
    user_id: "user-1",
    practice_session_id: "practiceSessions-1",
    flashcard_id: "flashcards-1",
    was_correct: true,
    judgment_json: JSON.stringify({ verdict: "correct", feedback: "ok", correctedTranslation: "eu como pão" }),
    created_at: startedAt
  });
  client.seed("flashcardAttempts", "flashcardAttempts-2", {
    user_id: "user-1",
    practice_session_id: "practiceSessions-1",
    flashcard_id: "flashcards-2",
    was_correct: true,
    judgment_json: JSON.stringify({ verdict: "acceptable", feedback: "ok", correctedTranslation: "pão é bom", newSenseTranslation: "pão da vida", _senseCreated: true }),
    created_at: new Date(NOW.getTime() - 30_000).toISOString()
  });
  client.seed("words", "words-1", { user_id: "user-1", language_profile_id: "profile-1", lemma: "bread", display_text: "bread", translation: "pão" });
  client.seed("words", "words-2", { user_id: "user-1", language_profile_id: "profile-1", lemma: "butter", display_text: "butter", translation: "manteiga" });
  client.seed("wordSenses", "wordSenses-1", { user_id: "user-1", word_id: "words-1", translation: "pão", is_primary: true });
  client.seed("wordSenses", "wordSenses-2", { user_id: "user-1", word_id: "words-2", translation: "manteiga", is_primary: true });
}

describe("audit new words idle time", () => {
  beforeEach(() => { client.reset(); vi.useRealTimers(); });
  it("AUD-008: excludes twenty minutes idle after last answer from credited duration", async () => {
    seedCompletedSession();
    client.records.get("flashcardAttempts-1")!.fields.response_time_ms = 15_000;
    client.records.get("flashcardAttempts-2")!.fields.response_time_ms = 20_000;
    vi.spyOn(Date, "now").mockReturnValue(NOW.getTime() + 20 * 60_000);
    try {
      const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
      const result = await completeNewWordsPractice("practiceSessions-1", "audit-idle-duration");
      expect(result.durationSeconds).toBe(35);
    } finally { vi.restoreAllMocks(); }
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});

describe("audit new sense conflict", () => {
  it("AUD-013: a uniqueness loser does not report a newly created sense", async () => {
    client.reset();
    seedCompletedSession();
    client.records.delete("flashcardAttempts-1");
    client.records.delete("flashcardAttempts-2");
    Object.assign(client.records.get("flashcards-1")!.fields, { target_word_id: "words-1", target_sense_id: "wordSenses-1" });
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({ verdict: "acceptable", feedback: "Também está certo.", corrected_translation: "Eu como pão francês", new_sense_translation: "pão francês", sense_status: "new_sense", matchedSenseId: null }) });
    const { TeableRequestError } = await import("../../lib/supabase/client");
    const originalCreate = client.createRecord.bind(client);
    const spy = vi.spyOn(client, "createRecord").mockImplementation(async (table, fields) => {
      if (table === "wordSenses") {
        client.seed(table, "wordSenses-race-winner", { ...fields });
        throw new TeableRequestError("conflict");
      }
      return originalCreate(table, fields);
    });
    try {
      const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
      const result = await judgeNewWordsAttempt({ sessionId: "practiceSessions-1", sentenceId: "flashcards-1", clientAttemptId: "audit-sense-conflict", userTranslation: "eu como pão francês", responseTimeMs: 1000 });
      expect(client.byTable("wordSenses").filter(row => row.fields.translation === "pão francês")).toHaveLength(1);
      expect(result.judgment.newSenseTranslation).toBe("pão francês");
      expect(result.senseCreated).toBe(false);
      const attempt = client.byTable("flashcardAttempts")[0];
      expect(JSON.parse(String(attempt.fields.judgment_json))._senseCreated).toBe(false);
      expect(events.filter(event => event.name === "new_words_sense_expanded")).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });
});

import { createPracticeClock } from "../../packages/contracts/src/practice-clock";
it("AUD-008: answer clock excludes background, feedback pauses and reload gaps", async () => {
  let now = 0;
  const first = createPracticeClock(() => now);
  first.setActive(true); now += 5000;
  first.setActive(false); now += 20 * 60_000;
  first.setActive(true); now += 7000;
  first.setActive(false);
  const durableFirstAnswer = first.milliseconds();
  // A reload creates a fresh clock; the previously persisted answer is retained.
  now += 30 * 60_000;
  const second = createPracticeClock(() => now);
  second.setActive(true); now += 8000; second.setActive(false);
  const { newWordsActiveDurationSeconds } = await import("../../lib/learning/new-words");
  expect(newWordsActiveDurationSeconds([
    { fields: { response_time_ms: durableFirstAnswer } },
    { fields: { response_time_ms: second.milliseconds() } },
    { fields: { response_time_ms: 999999, undone_at: "2026-10-15" } },
    { fields: { response_time_ms: Number.NaN } },
    { fields: { response_time_ms: -1000 } },
  ])).toBe(20);
  expect(newWordsActiveDurationSeconds([{ fields: { response_time_ms: 999999 } }])).toBe(300);
});

it("AUD-013: outcome distinguishes insertion and preserves legacy return shape", async () => {
  client.reset();
  const { createWordSense, createWordSenseWithOutcome } = await import("../../lib/learning/word-senses");
  const fields = { user_id: "user-1", word_id: "word-1", translation: "livro" };
  const inserted = await createWordSenseWithOutcome(fields);
  expect(inserted.created).toBe(true);
  expect(inserted.sense.fields.translation).toBe("livro");
  const legacy = await createWordSense({ ...fields, translation: "reservar" });
  expect(legacy.fields.translation).toBe("reservar");
});
