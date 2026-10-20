import { beforeEach, describe, expect, it, vi } from "vitest";

const user = { id: "user-a", fields: {} };
const profile = { id: "profile-a", fields: { language_code: "es", language_name: "Espanhol" } };
const cards = [
  { id: "card-a", sessionId: "session-a", type: "target_to_native", targetWordId: "word-a", supportingWordIds: [], prompt: "hola", expectedAnswer: "olá", acceptedAnswers: [], translation: "olá", difficulty: 1 },
  { id: "card-b", sessionId: "session-a", type: "native_to_target", targetWordId: "word-b", supportingWordIds: [], prompt: "bom dia", expectedAnswer: "buen día", acceptedAnswers: [], translation: "bom dia", difficulty: 2 }
];
const fullResult = {
  score: 100, correctCards: 2, wrongCards: 0, totalCards: 2, reviewedWords: 2,
  uniqueCardCount: 2, presentationCount: 2, firstAttemptCorrect: 2, recoveredCards: 0,
  firstAttemptAccuracy: 100, eventualRecallAccuracy: 100, productionAccuracy: 100,
  comprehensionAccuracy: 100, listeningAccuracy: null, averageResponseTimeMs: 1500,
  durationSeconds: 12, difficultWords: 0, slowWords: 0, achievementsUnlocked: []
};

let session: { id: string; fields: Record<string, unknown> };
let authoritativeResult: Record<string, unknown>;
let ledger: { completionId: string; result: Record<string, unknown> } | null;
let failAtomicCallOnce = false;
let durableInFlight: Promise<{ status: string; result?: Record<string, unknown> }> | null = null;
const updateRecord = vi.fn();
const createEvent = vi.fn();
const listRecords = vi.fn();
const listAllRecords = vi.fn();
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn();
const completeFlashcardPracticeDurably = vi.fn();

vi.mock("../../lib/ai/client", () => ({ createChatCompletion: vi.fn() }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: vi.fn(async () => user),
  getActiveLanguageProfile: vi.fn(async () => profile),
  getDailyNewCardsQuota: vi.fn(() => 10)
}));
vi.mock("../../lib/learning/achievements", () => ({ previewAchievements: vi.fn(async () => []) }));
vi.mock("../../lib/learning/quests", () => ({
  collectQuestInputs: vi.fn(async () => ({ userId: user.id, dayStamp: "2026-09-12", conversationsToday: 0, flashcardsToday: 0, bestFlashcardScoreToday: 0, newWordsToday: 0, minutesToday: 0, queueSessionCardCount: 0 })),
  buildDailyQuests: vi.fn(() => [])
}));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ listRecords, listAllRecords, listRecordsWhere, listRecordsWhereAll, updateRecord, createEvent, completeFlashcardPracticeDurably })
}));

describe("flashcard completion persistence", () => {
  beforeEach(() => {
    session = {
      id: "session-a",
      fields: {
        user_id: user.id,
        language_profile_id: profile.id,
        type: "flashcards",
        status: "active",
        started_at: "2026-09-12T12:00:00.000Z",
        focus: JSON.stringify({ wordIds: ["word-a", "word-b"], cards })
      }
    };
    authoritativeResult = { ...fullResult };
    ledger = null;
    failAtomicCallOnce = false;
    durableInFlight = null;
    vi.clearAllMocks();
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcardAttempts") return [];
      if (table === "words") return [
        { id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } },
        { id: "word-b", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 8 } }
      ];
      if (table === "flashcards") return [];
      return [];
    });
    listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) =>
      ((await listRecords(table)) as Array<{ fields: Record<string, unknown> }>).filter((record) => String(record.fields[field] ?? "") === value)
    );
    listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) =>
      ((await listRecords(table)) as Array<{ fields: Record<string, unknown> }>).filter((record) =>
        filters.every((filter) => String(record.fields[filter.field] ?? "") === filter.value)
      )
    );
    listAllRecords.mockResolvedValue([]);
    updateRecord.mockResolvedValue({ id: "unused", fields: {} });
    createEvent.mockResolvedValue({ id: "unused", fields: {} });
    completeFlashcardPracticeDurably.mockImplementation(async (input: { clientCompletionId: string }) => {
      if (session.fields.user_id !== user.id || session.fields.language_profile_id !== profile.id) return { status: "not_found" };
      if (durableInFlight) return durableInFlight;
      const operation = (async () => {
        await Promise.resolve();
        if (failAtomicCallOnce) {
          failAtomicCallOnce = false;
          throw new Error("simulated transaction rollback");
        }
        if (ledger) return ledger.completionId === input.clientCompletionId
          ? { status: "effects_completed", result: ledger.result }
          : { status: "conflict" };
        ledger = { completionId: input.clientCompletionId, result: { ...authoritativeResult } };
        return { status: "effects_completed", result: ledger.result };
      })();
      durableInFlight = operation;
      try { return await operation; } finally { if (durableInFlight === operation) durableInFlight = null; }
    });
  });

  it("rejects a legacy completion of a non-Portuguese snapshot before durable effects", async () => {
    session.fields.native_language_code = 'en';
    session.fields.target_language_code = 'es';
    session.fields.content_contract_version = 2;
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    await expect(completeFlashcardPractice('session-a', 'completion-123', [])).rejects.toMatchObject({ code: 'client_update_required', status: 409 });
    expect(completeFlashcardPracticeDurably).not.toHaveBeenCalled();
  });

  it("returns the immutable database-derived result for a stable completion id", async () => {
    authoritativeResult = { ...fullResult, score: 50, correctCards: 1, wrongCards: 1, presentationCount: 4 };
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const answers = [
      attempt("card-a", 1, "olá", "good"),
      attempt("card-b", 1, "", "forgot"),
      attempt("card-b", 2, "", "forgot"),
      attempt("card-b", 3, "", "forgot")
    ];

    const first = await completeFlashcardPractice("session-a", "completion-123", answers);
    const second = await completeFlashcardPractice("session-a", "completion-123", answers);

    expect(first).toEqual(authoritativeResult);
    expect(second).toEqual(first);
    expect(completeFlashcardPracticeDurably).toHaveBeenCalledTimes(2);
    expect(completeFlashcardPracticeDurably).toHaveBeenLastCalledWith({ sessionId: "session-a", profileId: "profile-a", clientCompletionId: "completion-123" });
    expect(updateRecord).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
  });

  it("does not let submitted answers select the authoritative result", async () => {
    authoritativeResult = { ...fullResult, score: 0, correctCards: 0, wrongCards: 2 };
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const result = await completeFlashcardPractice("session-a", "completion-123", cards.map((card) => attempt(card.id, 1, card.expectedAnswer, "good")));

    expect(result).toMatchObject({ score: 0, correctCards: 0, wrongCards: 2 });
    expect(completeFlashcardPracticeDurably.mock.calls[0][0]).not.toHaveProperty("result");
    expect(completeFlashcardPracticeDurably.mock.calls[0][0]).not.toHaveProperty("effectsPlan");
  });

  it("rejects a different completion id after durable accounting", async () => {
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const answers = cards.map((card) => attempt(card.id, 1, card.expectedAnswer, "good"));
    await completeFlashcardPractice("session-a", "completion-123", answers);
    await expect(completeFlashcardPractice("session-a", "completion-456", answers)).rejects.toMatchObject({ status: 409 });
  });

  it("coalesces immediate duplicate completions before the first database await", async () => {
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const answers = cards.map((card) => attempt(card.id, 1, card.expectedAnswer, "good"));
    const [first, second] = await Promise.all([
      completeFlashcardPractice("session-a", "completion-123", answers),
      completeFlashcardPractice("session-a", "completion-123", answers)
    ]);

    expect(first).toEqual(second);
    expect(completeFlashcardPracticeDurably).toHaveBeenCalledTimes(1);
  });

  it("retries the same id after an atomic transaction failure without partial client effects", async () => {
    failAtomicCallOnce = true;
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const answers = cards.map((card) => attempt(card.id, 1, card.expectedAnswer, "good"));

    await expect(completeFlashcardPractice("session-a", "completion-before-crash", answers)).rejects.toThrow(/transaction rollback/);
    expect(ledger).toBeNull();
    expect(updateRecord).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();

    const recovered = await completeFlashcardPractice("session-a", "completion-before-crash", answers);
    expect(recovered).toEqual(authoritativeResult);
    expect(ledger).toMatchObject({ completionId: "completion-before-crash" });
  });

  it("maps incomplete and busy durable session states to retry-safe conflicts", async () => {
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    const answers = cards.map((card) => attempt(card.id, 1, card.expectedAnswer, "good"));
    completeFlashcardPracticeDurably.mockResolvedValueOnce({ status: "queue_incomplete" });
    await expect(completeFlashcardPractice("session-a", "completion-queue", answers)).rejects.toMatchObject({ status: 409 });
    completeFlashcardPracticeDurably.mockResolvedValueOnce({ status: "busy" });
    await expect(completeFlashcardPractice("session-a", "completion-busy", answers)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects sessions outside the authenticated learner scope before RPC effects", async () => {
    session.fields.user_id = "user-b";
    const { completeFlashcardPractice } = await import("../../lib/learning/flashcards");
    await expect(completeFlashcardPractice("session-a", "completion-123", [])).rejects.toMatchObject({ status: 404 });
    expect(completeFlashcardPracticeDurably).not.toHaveBeenCalled();
  });
});

function attempt(cardId: string, presentationNumber: number, userAnswer: string, rating: "forgot" | "hard" | "good" | "easy") {
  return { cardId, presentationNumber, userAnswer, rating, forgot: rating === "forgot", usedSpeech: false, responseTimeMs: 1500 };
}
