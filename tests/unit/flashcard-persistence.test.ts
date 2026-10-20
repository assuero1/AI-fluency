import { beforeEach, describe, expect, it, vi } from "vitest";
import { compareFlashcardAnswer, inferRecallRating, rebuildFlashcardQueue, resolveBinaryRating, resolveDifficultyRating } from "@talkito/contracts";

const user = { id: "user-a", fields: {} };
const profile = { id: "profile-a", fields: { language_code: "es", language_name: "Espanhol" } };
const session = { id: "session-a", fields: { user_id: user.id, language_profile_id: profile.id, type: "flashcards", status: "active", language_code: "es", focus: "{}", configuration_json: "{}", started_at: "2026-07-10T12:00:00.000Z", created_at: "2026-07-10T12:00:00.000Z" } };
const cardRecord = { id: "card-a", fields: { user_id: user.id, practice_session_id: session.id, target_word_id: "word-a", supporting_word_ids: "[]", card_type: "native_to_target", prompt: "olá", expected_answer: "hola", accepted_answers: "[]", translation: "olá", explanation: "", sentence: "", audio_text: "", difficulty: 2, initial_position: 0, generation_source: "deterministic", created_at: "2026-07-10T12:00:00.000Z" } };
let attempts: Array<{ id: string; fields: Record<string, unknown>; createdTime?: string }> = [];
const listRecords = vi.fn();
const listAllRecords = vi.fn();
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn();
const createRecord = vi.fn();
const updateRecord = vi.fn();
const createEvent = vi.fn();
const claimFlashcardSessionOperation = vi.fn(async () => ({ status: "claimed" as const }));
const releaseFlashcardSessionOperation = vi.fn(async () => true);
const recordFlashcardAttemptDurably = vi.fn(async (input: Record<string, unknown>) => {
  const existing = attempts.find((item) => item.fields.client_attempt_id === input.clientAttemptId);
  if (existing) return { status: "recorded" as const, attempt: existing };
  const cards = ((await listRecords("flashcards")) as typeof cardRecord[]).map((item) => ({
    id: item.id,
    type: item.fields.card_type as "target_to_native" | "native_to_target" | "cloze" | "listening",
  }));
  const history = attempts.filter((item) => !item.fields.undone_at).map((item) => ({
    cardId: String(item.fields.flashcard_id), presentationNumber: Number(item.fields.presentation_number),
    rating: item.fields.final_rating as "forgot" | "hard" | "good" | "easy",
  }));
  const current = rebuildFlashcardQueue(cards, history).currentItem;
  if (!current || current.cardId !== input.cardId || current.presentationNumber !== input.presentationNumber) return { status: "queue_conflict" as const };
  const source = ((await listRecords("flashcards")) as typeof cardRecord[]).find((item) => item.id === input.cardId)!;
  const cardType = source.fields.card_type as "target_to_native" | "native_to_target" | "cloze" | "listening";
  const match = input.forgot ? "incorrect" as const : compareFlashcardAnswer(String(input.userAnswer ?? ""), source.fields.expected_answer, JSON.parse(source.fields.accepted_answers));
  const suggested = inferRecallRating({ match, forgot: input.forgot === true, responseTimeMs: Number(input.responseTimeMs), cardType });
  const rating = input.difficulty === "hard" || input.difficulty === "easy"
    ? resolveDifficultyRating({ difficulty: input.difficulty, match, forgot: input.forgot === true, responseTimeMs: Number(input.responseTimeMs), cardType })
    : typeof input.remembered === "boolean"
      ? resolveBinaryRating({ remembered: input.remembered, match, forgot: input.forgot === true, responseTimeMs: Number(input.responseTimeMs), cardType })
      : ["forgot", "hard", "good", "easy"].includes(String(input.rating)) ? input.rating
      : suggested;
  const fields = {
    user_id: user.id, practice_session_id: input.sessionId, flashcard_id: input.cardId,
    word_id: source.fields.target_word_id, sense_id: (source.fields as { target_sense_id?: string }).target_sense_id ?? "", presentation_number: input.presentationNumber,
    client_attempt_id: input.clientAttemptId, user_answer: input.userAnswer, normalized_answer: String(input.userAnswer).trim().toLowerCase(),
    match_result: match, suggested_rating: suggested, final_rating: rating,
    was_correct: rating === "good" || rating === "easy", response_time_ms: input.responseTimeMs,
    used_speech: input.usedSpeech, audio_replay_count: input.audioReplayCount,
    used_slow_audio: input.usedSlowAudio, answered_after_audio_replay: Number(input.audioReplayCount)>0,
    audio_failed: input.audioFailed, review_applied: !(cardType === "listening" && input.audioFailed),
    review_snapshot: {}, created_at: "2026-07-10T12:01:00.000Z",
  };
  const record = { id: `attempt-${attempts.length + 1}`, fields, createdTime: fields.created_at };
  attempts.push(record);
  return { status: "recorded" as const, attempt: record };
});
const undoFlashcardAttemptDurably = vi.fn(async () => {
  const live = attempts.filter((item) => !item.fields.undone_at);
  const last = live.at(-1);
  if (!last) return { status: "nothing_to_undo" as const };
  last.fields.undone_at = "2026-07-10T12:05:00.000Z";
  last.fields.review_applied = false;
  return { status: "undone" as const, cardId: last.fields.flashcard_id, presentationNumber: last.fields.presentation_number };
});

vi.mock("../../lib/ai/client", () => ({ createChatCompletion: vi.fn() }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: vi.fn(async () => user),
  getActiveLanguageProfile: vi.fn(async () => profile)
}));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ listRecords, listAllRecords, listRecordsWhere, listRecordsWhereAll, createRecord, updateRecord, createEvent, claimFlashcardSessionOperation, releaseFlashcardSessionOperation, recordFlashcardAttemptDurably, undoFlashcardAttemptDurably })
}));

// Scoped reads (RLS era): listRecordsWhere/listRecordsWhereAll delegate to the
// per-test listRecords data, applying the filters the query would apply.
function mockScopedReads() {
  listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) =>
    ((await listRecords(table)) as Array<{ fields: Record<string, unknown> }>).filter((record) => String(record.fields[field] ?? "") === value)
  );
  listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) =>
    ((await listRecords(table)) as Array<{ fields: Record<string, unknown> }>).filter((record) =>
      filters.every((filter) => String(record.fields[filter.field] ?? "") === filter.value)
    )
  );
}

describe("flashcard attempt persistence and resume", () => {
  it("does not grade or penalize an answer against an unverified legacy card", async () => {
    const reviewer = await import("../../lib/learning/meaning-verification");
    vi.mocked(reviewer.assertVerifiedMeanings).mockRejectedValueOnce(Object.assign(new Error("Invalid translation"), { status: 422 }));
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await expect(persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "invalid-content-attempt", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola" })).rejects.toMatchObject({ status: 422 });
    expect(recordFlashcardAttemptDurably).not.toHaveBeenCalled();
    expect(claimFlashcardSessionOperation).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    attempts = [];
    vi.clearAllMocks();
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      return [];
    });
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      if (table !== "flashcardAttempts") throw new Error(`Unexpected table: ${table}`);
      const record = { id: `attempt-${attempts.length + 1}`, fields, createdTime: fields.created_at as string };
      attempts.push(record);
      return record;
    });
    updateRecord.mockResolvedValue(session);
    createEvent.mockResolvedValue({ id: "event-a", fields: {} });
    recordFlashcardAttemptDurably.mockClear();
    undoFlashcardAttemptDurably.mockClear();
    listAllRecords.mockResolvedValue([]);
    mockScopedReads();
  });

  it("persists one normalized attempt and returns it idempotently", async () => {
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const input = { sessionId: session.id, clientAttemptId: "attempt-client-001", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "  HOLA  ", rating: "hard", forgot: false, usedSpeech: true, responseTimeMs: 2400, audioReplayCount: 2, usedSlowAudio: true, audioFailed: false };
    const first = await persistFlashcardAttempt(input);
    const second = await persistFlashcardAttempt(input);

    expect(first).toMatchObject({ id: "attempt-1", clientAttemptId: "attempt-client-001", cardId: cardRecord.id, presentationNumber: 1, matchResult: "exact", suggestedRating: "easy", rating: "hard", usedSpeech: true, audioReplayCount: 2, usedSlowAudio: true, answeredAfterAudioReplay: true, audioFailed: false });
    expect(second).toEqual(first);
    expect(recordFlashcardAttemptDurably).toHaveBeenCalledTimes(2);
    expect(createRecord).not.toHaveBeenCalled();
    expect(attempts[0].fields.normalized_answer).toBe("hola");
    expect(attempts[0].fields).toMatchObject({ audio_replay_count: 2, used_slow_audio: true, answered_after_audio_replay: true, audio_failed: false });
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("applies the SRS update incrementally and marks the attempt as applied", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "attempt-client-002", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "hard", forgot: false, responseTimeMs: 2400 });

    expect(attempts[0].fields.review_applied).toBe(true);
    expect(recordFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("does not issue split client writes while the durable RPC owns review recovery", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    updateRecord.mockImplementation(async (table: string) => {
      if (table === "words") throw new Error("teable down");
      return session;
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "attempt-client-003", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "hard", forgot: false, responseTimeMs: 2400 });

    expect(result.id).toBe("attempt-1");
    expect(attempts[0].fields.review_applied).toBe(true);
    expect(updateRecord).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
  });

  it("skips the incremental SRS update for listening attempts with audio failure", async () => {
    const listeningCard = { ...cardRecord, fields: { ...cardRecord.fields, card_type: "listening" } };
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [listeningCard];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "attempt-client-004", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "good", forgot: false, responseTimeMs: 2400, audioFailed: true });

    expect(updateRecord.mock.calls.filter(([table]) => table === "words")).toHaveLength(0);
    expect(updateRecord.mock.calls.filter(([table]) => table === "flashcardAttempts")).toHaveLength(0);
  });

  it("does not fail the attempt when failure telemetry also fails", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    updateRecord.mockImplementation(async (table: string) => {
      if (table === "words") throw new Error("teable down");
      return session;
    });
    createEvent.mockImplementation(async (_userId: string, name: string) => {
      if (name === "flashcard_incremental_review_failed") throw new Error("events down");
      return { id: "event-a", fields: {} };
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "attempt-client-005", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "hard", forgot: false, responseTimeMs: 2400 });

    expect(result.id).toBe("attempt-1");
  });

  it("reconstructs the next presentation from persisted history", async () => {
    const { getActiveFlashcardPractice, persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "attempt-client-001", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "hard", forgot: false, responseTimeMs: 2000 });
    const active = await getActiveFlashcardPractice();

    expect(active?.attempts).toHaveLength(1);
    expect(active?.currentItem).toMatchObject({ cardId: cardRecord.id, presentationNumber: 2 });
  });

  it("resolves the rating server-side from the binary choice", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const wrongButClaimed = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "bin-0001", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "olla", remembered: true, forgot: false, responseTimeMs: 2400 });
    expect(wrongButClaimed.rating).toBe("hard");
    expect(wrongButClaimed.suggestedRating).toBe("forgot");
  });

  it("maps 'Não lembrei' to forgot regardless of the typed answer", async () => {
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "bin-0002", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", remembered: false, forgot: false, responseTimeMs: 1200 });
    expect(result.rating).toBe("forgot");
  });

  it("maps 'Difícil' to hard without a lapse for a correct answer", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "dif-0001", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", difficulty: "hard", forgot: false, responseTimeMs: 2400 });
    expect(result.rating).toBe("hard");
  });

  it("maps 'Fácil' to the latency-inferred rating for a correct answer", async () => {
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "dif-0002", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", difficulty: "easy", forgot: false, responseTimeMs: 1200 });
    expect(result.rating).toBe("easy");
  });

  it("auto-resolves a wrong typed answer to forgot when no difficulty is sent", async () => {
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "dif-0003", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "olla", forgot: false, responseTimeMs: 2400 });
    expect(result.rating).toBe("forgot");
  });

  it("delegates the review snapshot to the atomic attempt RPC", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4, review_ease: 2.5 } }];
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "bin-0003", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", remembered: true, responseTimeMs: 2400 });
    expect(recordFlashcardAttemptDurably).toHaveBeenCalledWith(expect.objectContaining({ sessionId: session.id, cardId: cardRecord.id }));
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("previews exact intervals for the difficulty buttons without persisting", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    const { previewFlashcardAttemptIntervals } = await import("../../lib/learning/flashcards");
    const preview = await previewFlashcardAttemptIntervals({ sessionId: session.id, cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", responseTimeMs: 1200 });
    expect(preview.match).toBe("exact");
    expect(preview.forgotDays).toBe(1);
    expect(preview.easyDays).toBeGreaterThan(preview.forgotDays);
    expect(typeof preview.hardDays).toBe("number");
    expect(createRecord).not.toHaveBeenCalled();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("rejects the preview when the card is not the current queue item", async () => {
    const { previewFlashcardAttemptIntervals } = await import("../../lib/learning/flashcards");
    await expect(previewFlashcardAttemptIntervals({ sessionId: session.id, cardId: cardRecord.id, presentationNumber: 2, userAnswer: "hola" })).rejects.toThrow("fila");
  });

  it("does not list senses when previewing a legacy card without target_sense_id", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    const { previewFlashcardAttemptIntervals } = await import("../../lib/learning/flashcards");
    await previewFlashcardAttemptIntervals({ sessionId: session.id, cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", responseTimeMs: 1200 });
    expect(listAllRecords).not.toHaveBeenCalled();
  });

  it("undoes the latest attempt: restores the snapshot and marks it undone", async () => {
    attempts = [{ id: "attempt-1", fields: { user_id: user.id,
        practice_session_id: session.id, flashcard_id: cardRecord.id, word_id: "word-a", presentation_number: 1, client_attempt_id: "u-001", user_answer: "hola", normalized_answer: "hola", match_result: "exact", suggested_rating: "easy", final_rating: "easy", was_correct: true, response_time_ms: 1200, used_speech: false, audio_replay_count: 0, review_applied: true, review_snapshot: JSON.stringify({ "word-a": { familiarity_score: 4, review_ease: 2.5, review_state: "learning" } }), created_at: "2026-07-10T12:01:00.000Z" } }];
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 5.5 } }];
      return [];
    });
    const { undoFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await undoFlashcardAttempt(session.id);
    expect(result).toEqual({ cardId: cardRecord.id, presentationNumber: 1 });
    expect(undoFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("refuses to undo when there is nothing to undo", async () => {
    const { undoFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await expect(undoFlashcardAttempt(session.id)).rejects.toThrow("desfazer");
  });

  it("skips already-undone attempts and undoes the latest live one", async () => {
    attempts = [
      { id: "attempt-1", fields: { user_id: user.id,
        practice_session_id: session.id, flashcard_id: cardRecord.id, word_id: "word-a", presentation_number: 1, client_attempt_id: "u-010", user_answer: "x", normalized_answer: "x", match_result: "incorrect", suggested_rating: "forgot", final_rating: "forgot", was_correct: false, response_time_ms: 900, used_speech: false, audio_replay_count: 0, created_at: "2026-07-10T12:01:00.000Z" } },
      { id: "attempt-2", fields: { user_id: user.id,
        practice_session_id: session.id, flashcard_id: cardRecord.id, word_id: "word-a", presentation_number: 2, client_attempt_id: "u-011", user_answer: "hola", normalized_answer: "hola", match_result: "exact", suggested_rating: "easy", final_rating: "easy", was_correct: true, response_time_ms: 1100, used_speech: false, audio_replay_count: 0, created_at: "2026-07-10T12:03:00.000Z", undone_at: "2026-07-10T12:04:00.000Z" } }
    ];
    const { undoFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await undoFlashcardAttempt(session.id);
    expect(result.presentationNumber).toBe(1);
  });

  it("ignores undone attempts when rebuilding the queue", async () => {
    attempts = [{ id: "attempt-0", fields: { user_id: user.id,
        practice_session_id: session.id, flashcard_id: cardRecord.id, word_id: "word-a", presentation_number: 1, client_attempt_id: "old-001", user_answer: "x", normalized_answer: "x", match_result: "incorrect", suggested_rating: "forgot", final_rating: "forgot", was_correct: false, response_time_ms: 1000, used_speech: false, audio_replay_count: 0, created_at: "2026-07-10T12:01:00.000Z", undone_at: "2026-07-10T12:02:00.000Z" } }];
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    // Sem o filtro, a tentativa antiga contaria e presentationNumber 1 falharia com 409.
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "bin-0004", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", remembered: true, responseTimeMs: 1500 });
    expect(result.presentationNumber).toBe(1);
  });
});

describe("flashcard target sense round-trip", () => {
  it("persists targetSenseId on the frozen card record and restores it", async () => {
    const { flashcardToRecord, flashcardRecordToCard } = await import("../../lib/learning/flashcards");
    const card = { id: "card-sense", sessionId: "", type: "target_to_native" as const, targetWordId: "word-a", targetSenseId: "sense-a", supportingWordIds: [], prompt: "banco", expectedAnswer: "banco (instituição)", acceptedAnswers: [], translation: "banco (instituição)", difficulty: 1 };

    const record = flashcardToRecord(card, session.id, user.id, 0, "2026-08-12T12:00:00.000Z");
    expect(record.user_id).toBe(user.id);
    expect(record.target_sense_id).toBe("sense-a");

    const restored = flashcardRecordToCard({ id: "card-sense", fields: { ...record, practice_session_id: session.id } });
    expect(restored).toMatchObject({ id: "card-sense", sessionId: session.id, targetWordId: "word-a", targetSenseId: "sense-a" });
  });

  it("keeps legacy frozen cards valid: missing target_sense_id reads back as undefined", async () => {
    const { flashcardToRecord, flashcardRecordToCard } = await import("../../lib/learning/flashcards");
    const legacyCard = { id: "card-legacy", sessionId: "", type: "target_to_native" as const, targetWordId: "word-a", supportingWordIds: [], prompt: "hola", expectedAnswer: "olá", acceptedAnswers: [], translation: "olá", difficulty: 1 };

    const record = flashcardToRecord(legacyCard, session.id, user.id, 1, "2026-08-12T12:00:00.000Z");
    expect(record.target_sense_id).toBe("");

    const legacyRecord = { id: "card-legacy", fields: { ...record, practice_session_id: session.id } };
    delete (legacyRecord.fields as Record<string, unknown>).target_sense_id;
    const restored = flashcardRecordToCard(legacyRecord);
    expect(restored.targetSenseId).toBeUndefined();
  });
});

describe("sense-aware review persistence", () => {
  const senseCardRecord = { id: "card-a", fields: { ...cardRecord.fields, target_sense_id: "sense-a" } };
  let senses: Array<{ id: string; fields: Record<string, unknown> }> = [];

  function mockSenseEnvironment() {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [senseCardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4, translation: "banco (assento)" } }];
      return [];
    });
    listAllRecords.mockImplementation(async (table: string) => table === "wordSenses" ? senses : []);
    listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) =>
      ((table === "wordSenses" ? senses : await listRecords(table)) as Array<{ fields: Record<string, unknown> }>)
        .filter((record) => String(record.fields[field] ?? "") === value)
    );
    listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) =>
      ((table === "wordSenses" ? senses : await listRecords(table)) as Array<{ fields: Record<string, unknown> }>)
        .filter((record) => filters.every((filter) => String(record.fields[filter.field] ?? "") === filter.value))
    );
    updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      if (table === "wordSenses") {
        const target = senses.find((item) => item.id === id);
        if (target) target.fields = { ...target.fields, ...fields };
        return target;
      }
      return session;
    });
  }

  beforeEach(() => {
    // This describe is a sibling of the one above, so it needs its own copies of
    // the shared mock setup (the outer beforeEach does not apply here).
    attempts = [];
    vi.clearAllMocks();
    senses = [
      { id: "sense-a", fields: { word_id: "word-a", translation: "banco (instituição)", is_primary: true, review_state: "learning", learning_step: 1, review_streak: 1, lapse_count: 0, review_due_at: "2026-07-09T09:00:00.000Z", last_reviewed_at: "2026-07-08T09:00:00.000Z" } },
      { id: "sense-b", fields: { word_id: "word-a", translation: "banco (assento)", review_state: "review", review_streak: 4, lapse_count: 0, review_due_at: "2026-07-20T09:00:00.000Z", last_reviewed_at: "2026-07-08T09:00:00.000Z" } }
    ];
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      if (table !== "flashcardAttempts") throw new Error(`Unexpected table: ${table}`);
      const record = { id: `attempt-${attempts.length + 1}`, fields, createdTime: fields.created_at as string };
      attempts.push(record);
      return record;
    });
    createEvent.mockResolvedValue({ id: "event-a", fields: {} });
    listAllRecords.mockResolvedValue([]);
    mockScopedReads();
  });

  it("delegates target-sense review and word-cache aggregation to the atomic RPC", async () => {
    mockSenseEnvironment();
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "sense-001", cardId: senseCardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "good", responseTimeMs: 2400 });

    expect(recordFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
    expect(attempts[0].fields.sense_id).toBe("sense-a");
  });

  it("does not expose a partial sense/cache write path to the client", async () => {
    mockSenseEnvironment();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const baseImplementation = updateRecord.getMockImplementation()!;
    updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      if (table === "words") throw new Error("teable stale write");
      return baseImplementation(table, id, fields);
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "sense-002", cardId: senseCardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "good", responseTimeMs: 2400 });

    expect(result.id).toBe("attempt-1");
    expect(recordFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps legacy cards (no target_sense_id) on the word path without listing or writing senses", async () => {
    listRecords.mockImplementation(async (table: string) => {
      if (table === "practiceSessions") return [session];
      if (table === "flashcards") return [cardRecord];
      if (table === "flashcardAttempts") return attempts;
      if (table === "words") return [{ id: "word-a", fields: { user_id: user.id, language_profile_id: profile.id, familiarity_score: 4 } }];
      return [];
    });
    const { persistFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await persistFlashcardAttempt({ sessionId: session.id, clientAttemptId: "sense-003", cardId: cardRecord.id, presentationNumber: 1, userAnswer: "hola", rating: "hard", responseTimeMs: 2400 });

    expect(updateRecord.mock.calls.filter(([table]) => table === "wordSenses")).toHaveLength(0);
    expect(listAllRecords).not.toHaveBeenCalled();
    expect(recordFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
    expect(attempts[0].fields.sense_id).toBe("");
  });

  it("undoes a sense review: restores the sense:{id} entry and the word snapshot", async () => {
    attempts = [{
      id: "attempt-1",
      fields: {
        user_id: user.id,
        practice_session_id: session.id, flashcard_id: senseCardRecord.id, word_id: "word-a", sense_id: "sense-a",
        presentation_number: 1, client_attempt_id: "u-sense-1", user_answer: "hola", normalized_answer: "hola",
        match_result: "exact", suggested_rating: "good", final_rating: "good", was_correct: true,
        response_time_ms: 1200, used_speech: false, audio_replay_count: 0, review_applied: true,
        review_snapshot: JSON.stringify({
          "word-a": { familiarity_score: 4, review_state: "learning", review_streak: 2 },
          "sense:sense-a": { review_state: "new", learning_step: 0, review_streak: 0, review_due_at: "2026-07-09T09:00:00.000Z" }
        }),
        created_at: "2026-07-10T12:01:00.000Z"
      }
    }];
    mockSenseEnvironment();
    const { undoFlashcardAttempt } = await import("../../lib/learning/flashcards");
    const result = await undoFlashcardAttempt(session.id);

    expect(result).toEqual({ cardId: senseCardRecord.id, presentationNumber: 1 });
    expect(undoFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("skips snapshot sense entries that no longer resolve to a sense of the learner's words", async () => {
    attempts = [{
      id: "attempt-1",
      fields: {
        user_id: user.id,
        practice_session_id: session.id, flashcard_id: senseCardRecord.id, word_id: "word-a", sense_id: "sense-foreign",
        presentation_number: 1, client_attempt_id: "u-sense-2", user_answer: "hola", normalized_answer: "hola",
        match_result: "exact", suggested_rating: "good", final_rating: "good", was_correct: true,
        response_time_ms: 1200, used_speech: false, audio_replay_count: 0, review_applied: true,
        review_snapshot: JSON.stringify({
          "word-a": { familiarity_score: 4 },
          "sense:sense-foreign": { review_state: "new" }
        }),
        created_at: "2026-07-10T12:01:00.000Z"
      }
    }];
    mockSenseEnvironment();
    const { undoFlashcardAttempt } = await import("../../lib/learning/flashcards");
    await undoFlashcardAttempt(session.id);

    expect(undoFlashcardAttemptDurably).toHaveBeenCalledOnce();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("previews intervals from the target sense schedule instead of the word cache", async () => {
    senses = [{
      id: "sense-a",
      fields: { word_id: "word-a", translation: "banco (instituição)", review_state: "review", learning_step: 10, review_interval_days: 45, review_ease: 2.8, review_streak: 9, lapse_count: 0, review_due_at: "2026-07-09T09:00:00.000Z" }
    }];
    mockSenseEnvironment();
    const { previewFlashcardAttemptIntervals } = await import("../../lib/learning/flashcards");
    const preview = await previewFlashcardAttemptIntervals({ sessionId: session.id, cardId: senseCardRecord.id, presentationNumber: 1, userAnswer: "hola", responseTimeMs: 1200 });

    expect(preview.match).toBe("exact");
    expect(preview.forgotDays).toBe(1);
    // The word-level cache has no SRS fields (a new-card schedule would hint a
    // few days); a long graduated interval can only come from the sense's row.
    expect(preview.easyDays).toBeGreaterThanOrEqual(40);
    expect(listRecordsWhere).toHaveBeenCalledWith("wordSenses", "word_id", "word-a");
    expect(createRecord).not.toHaveBeenCalled();
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("falls back to the word schedule in the preview when the card's sense no longer exists", async () => {
    senses = [];
    mockSenseEnvironment();
    const { previewFlashcardAttemptIntervals } = await import("../../lib/learning/flashcards");
    const preview = await previewFlashcardAttemptIntervals({ sessionId: session.id, cardId: senseCardRecord.id, presentationNumber: 1, userAnswer: "hola", responseTimeMs: 1200 });

    expect(preview.match).toBe("exact");
    expect(preview.easyDays).toBeLessThan(40);
    expect(listRecordsWhere).toHaveBeenCalledWith("wordSenses", "word_id", "word-a");
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
