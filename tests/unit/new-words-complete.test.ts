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

describe("completeNewWordsPractice", () => {
  beforeEach(() => {
    client.reset();
    previewAchievements.mockClear();
    collectQuestInputs.mockClear();
    buildDailyQuests.mockClear();
  });

  it.each(['achievement', 'quest', 'feedback'] as const)('round09 excludes new-sense-only targets from new spelling %s credit', async metric => {
    seedCompletedSession();
    collectQuestInputs.mockResolvedValueOnce({ dayStamp: '2026-09-12', newWordsToday: 0 } as Awaited<ReturnType<typeof collectQuestInputs>>);
    const session = client.records.get('practiceSessions-1')!;
    session.fields.configuration_json = JSON.stringify({ vocabularyLearningPolicy: 'sense-curriculum-v1', curriculumTargets: [
      { wordId: 'words-1', senseId: 'wordSenses-1', kind: 'new_sense' },
      { wordId: 'words-2', senseId: 'wordSenses-2', kind: 'new_sense' },
    ] });
    const { completeNewWordsPractice } = await import('../../lib/learning/new-words');
    const result = await completeNewWordsPractice('practiceSessions-1', `round09-sense-${metric}`);
    expect(result.words.map(word => word.kind)).toEqual(['new_sense', 'new_sense']);
    if (metric === 'achievement') expect(previewAchievements).toHaveBeenCalledWith('user-1', {}, { newWordsLearned: 0 });
    if (metric === 'feedback') expect(client.ledgers.get('practiceSessions-1')?.effectsPlan.feedback).toMatchObject({ wordCount: 0 });
    if (metric === 'quest') expect((buildDailyQuests.mock.calls as unknown[][]).at(-1)?.[0]).toMatchObject({ newWordsToday: 0 });
  });

  it("does not report a new meaning when persistence rejected it or found a duplicate", async () => {
    seedCompletedSession();
    const attempt = client.records.get("flashcardAttempts-2")!;
    attempt.fields.judgment_json = JSON.stringify({ verdict: "acceptable", feedback: "ok", newSenseTranslation: "pão da vida", _senseCreated: false });
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    const result = await completeNewWordsPractice("practiceSessions-1", "audit-no-sense-created");
    expect(result.newSensesAdded).toBe(0);
    expect(JSON.parse(String(client.records.get("practiceSessions-1")?.fields.focus)).expandedSenses).toBe(0);
  });

  it("conclui com score 100 e é idempotente", async () => {
    seedCompletedSession();
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    const first = await completeNewWordsPractice("practiceSessions-1", "complete-0001");
    const second = await completeNewWordsPractice("practiceSessions-1", "complete-0001");
    expect(first.score).toBe(100);
    expect(first.sentenceCount).toBe(2);
    expect(first.wordCount).toBe(2);
    expect(first.newSensesAdded).toBe(1);
    expect(first.durationSeconds).toBeGreaterThanOrEqual(0);
    expect(second).toEqual(first);
    // Idempotência persistida: resultado guardado no focus, evento único.
    expect(events.filter((event) => event.name === "new_words_session_completed")).toHaveLength(1);
    const session = client.records.get("practiceSessions-1");
    expect(session?.fields.status).toBe("completed");
  });

  it("claims completion durably before side effects and converges concurrent retries on one result", async () => {
    seedCompletedSession();
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");

    const [first, retry] = await Promise.all([
      completeNewWordsPractice("practiceSessions-1", "complete-concurrent"),
      completeNewWordsPractice("practiceSessions-1", "complete-concurrent"),
    ]);

    expect(retry).toEqual(first);
    expect(effectTimeline[0]).toBe("claim");
    expect(effectTimeline.filter((entry) => entry === "claim")).toHaveLength(1);
    expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
    expect(events.filter((event) => event.name === "new_words_session_completed")).toHaveLength(1);
  });

  it("rolls back claim and effects together when the atomic completion fails", async () => {
    seedCompletedSession();
    client.failFinalizeOnce = "crash_after_claim";
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");

    await expect(completeNewWordsPractice("practiceSessions-1", "complete-crash-001")).rejects.toThrow(/simulated process crash/);
    expect(client.ledgers.has("practiceSessions-1")).toBe(false);
    expect(client.records.get("practiceSessions-1")?.fields.status).toBe("active");
    expect(effectCounts).toEqual({ baseXp: 0, quests: 0, achievements: 0, completionEvent: 0, feedback: 0 });

    const recovered = await completeNewWordsPractice("practiceSessions-1", "complete-crash-001");
    expect(recovered.score).toBe(100);
    expect(client.ledgers.get("practiceSessions-1")?.state).toBe("effects_completed");
    expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
  });

  it("recovers a stuck pending ledger after the client loses its in-memory completion id", async () => {
    seedCompletedSession();
    await client.claimNewWordsCompletion({
      sessionId: "practiceSessions-1", profileId: "profile-1", clientCompletionId: "complete-before-restart",
      result: { score: 100 }, effectsPlan: { feedback: { wordCount: 2 } }, endedAt: startedAt,
      durationSeconds: 60, sentenceCount: 2, correctSentences: 2, score: 100, newSensesAdded: 0,
    });
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");

    const recovered = await completeNewWordsPractice("practiceSessions-1", "complete-after-restart");
    expect(recovered.score).toBe(100);
    expect(client.ledgers.get("practiceSessions-1")).toMatchObject({
      completionId: "complete-before-restart",
      state: "effects_completed",
    });
    expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
  });

  it("never trusts a completed session marker while its durable effects remain pending", async () => {
    seedCompletedSession();
    await client.claimNewWordsCompletion({
      sessionId: "practiceSessions-1", profileId: "profile-1", clientCompletionId: "complete-pending-marker",
      result: { score: 100 }, effectsPlan: { feedback: { wordCount: 2 } }, endedAt: startedAt,
      durationSeconds: 60, sentenceCount: 2, correctSentences: 2, score: 100, newSensesAdded: 0,
    });
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    const session = client.records.get("practiceSessions-1")!;
    session.fields.status = "completed";
    const focus = JSON.parse(String(session.fields.focus)) as Record<string, unknown>;
    session.fields.focus = JSON.stringify({ ...focus, completed: true, effectsState: "effects_pending" });

    await completeNewWordsPractice("practiceSessions-1", "complete-pending-marker");
    expect(client.ledgers.get("practiceSessions-1")?.state).toBe("effects_completed");
    expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
  });

  it("rolls back a completion-event failure and retries every required effect exactly once", async () => {
    seedCompletedSession();
    client.failFinalizeOnce = "completion_event";
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");

    await expect(completeNewWordsPractice("practiceSessions-1", "complete-event-001")).rejects.toThrow(/createEvent failed/);
    expect(client.ledgers.has("practiceSessions-1")).toBe(false);
    expect(effectCounts).toEqual({ baseXp: 0, quests: 0, achievements: 0, completionEvent: 0, feedback: 0 });

    const recovered = await completeNewWordsPractice("practiceSessions-1", "complete-event-001");
    const retry = await completeNewWordsPractice("practiceSessions-1", "complete-event-001");
    expect(retry).toEqual(recovered);
    expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
  });

  it.each(["after_base_xp", "after_quests", "after_achievements", "after_feedback"] as const)(
    "rolls back %s and a retry commits only the still-missing durable effects",
    async (failurePoint) => {
      seedCompletedSession();
      client.failFinalizeOnce = failurePoint;
      const { completeNewWordsPractice } = await import("../../lib/learning/new-words");

      await expect(completeNewWordsPractice("practiceSessions-1", `complete-${failurePoint}`)).rejects.toThrow(failurePoint);
      expect(client.ledgers.has("practiceSessions-1")).toBe(false);
      expect(effectCounts).toEqual({ baseXp: 0, quests: 0, achievements: 0, completionEvent: 0, feedback: 0 });

      await completeNewWordsPractice("practiceSessions-1", `complete-${failurePoint}`);
      expect(client.ledgers.get("practiceSessions-1")?.state).toBe("effects_completed");
      expect(effectCounts).toEqual({ baseXp: 1, quests: 1, achievements: 1, completionEvent: 1, feedback: 1 });
    },
  );

  it("classifies durable effects as required and client celebration as optional", async () => {
    const { NEW_WORDS_COMPLETION_EFFECT_POLICY } = await import("../../lib/learning/new-words");
    expect(NEW_WORDS_COMPLETION_EFFECT_POLICY.required).toEqual([
      "base_xp", "quest_xp", "achievements", "completion_event", "daily_feedback",
    ]);
    expect(NEW_WORDS_COMPLETION_EFFECT_POLICY.optional).toEqual([
      "client_celebration", "client_achievement_toast",
    ]);
  });

  it("does not create or expose another tenant's ledger", async () => {
    seedCompletedSession();
    client.authenticatedUserId = "user-2";
    const response = await client.claimNewWordsCompletion({
      sessionId: "practiceSessions-1", profileId: "profile-1", clientCompletionId: "complete-cross-tenant",
      result: { score: 100 }, effectsPlan: {}, endedAt: startedAt, durationSeconds: 60, sentenceCount: 2,
      correctSentences: 2, score: 100, newSensesAdded: 0,
    });
    expect(response).toEqual({ status: "not_found" });
    expect(client.ledgers.size).toBe(0);
  });

  it("does not let another tenant finalize an owned pending ledger", async () => {
    seedCompletedSession();
    const claim = await client.claimNewWordsCompletion({
      sessionId: "practiceSessions-1", profileId: "profile-1", clientCompletionId: "complete-owned",
      result: { score: 100 }, effectsPlan: {}, endedAt: startedAt, durationSeconds: 60, sentenceCount: 2,
      correctSentences: 2, score: 100, newSensesAdded: 0,
    });
    expect(claim).toMatchObject({ status: "effects_pending" });
    client.authenticatedUserId = "user-2";
    await expect(client.finalizeNewWordsCompletionEffects({
      sessionId: "practiceSessions-1", profileId: "profile-1", clientCompletionId: "complete-owned",
    })).resolves.toEqual({ status: "not_found" });
    expect(client.ledgers.get("practiceSessions-1")?.state).toBe("effects_pending");
  });

  it("recusa conclusão enquanto existirem frases pendentes", async () => {
    seedCompletedSession();
    client.records.delete("flashcardAttempts-2");
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    await expect(completeNewWordsPractice("practiceSessions-1", "complete-0001")).rejects.toMatchObject({ status: 409 });
  });

  it("recusa completion id diferente após a sessão já contabilizada", async () => {
    seedCompletedSession();
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    await completeNewWordsPractice("practiceSessions-1", "complete-0001");
    await expect(completeNewWordsPractice("practiceSessions-1", "complete-9999")).rejects.toMatchObject({ status: 409 });
  });

  it("devolve 404 para sessão inexistente", async () => {
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    await expect(completeNewWordsPractice("practiceSessions-404", "complete-0001")).rejects.toMatchObject({ status: 404 });
  });

  it("conta as palavras novas no feedback do dia", async () => {
    seedCompletedSession();
    const today = new Date().toISOString().slice(0, 10);
    client.seed("dailyFeedbacks", `dailyFeedbacks-${today}`, {
      user_id: "user-1",
      language_profile_id: "profile-1",
      date: today,
      new_words_count: 1
    });
    const { completeNewWordsPractice } = await import("../../lib/learning/new-words");
    await completeNewWordsPractice("practiceSessions-1", "complete-0001");
    expect(client.records.get(`dailyFeedbacks-${today}`)?.fields.new_words_count).toBe(3);
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
