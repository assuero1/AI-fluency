import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeableRequestError } from "@/lib/supabase/client";

type BuilderResult = { data: unknown; error: unknown };

// Query builder thenable: cada método retorna o próprio builder; await resolve data/error.
function makeBuilder(result: BuilderResult) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "order", "limit", "range", "eq", "is", "in", "insert", "update", "delete"]) {
    builder[method] = vi.fn(() => builder);
  }
  builder.single = vi.fn(() => Promise.resolve(result));
  builder.maybeSingle = vi.fn(() => Promise.resolve(result));
  builder.then = (resolve: (value: BuilderResult) => unknown) => resolve(result);
  return builder;
}

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
}));

import { createSupabaseTeableClient } from "@/lib/supabase/client";

function makeClient() {
  return createSupabaseTeableClient({ from: mocks.from, rpc: mocks.rpc } as never);
}

describe("SupabaseTeableClient", () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it('records a batch of known usages through one authenticated RPC and skips empty batches', async () => {
    const client = makeClient();
    expect(await client.recordKnownVocabularyUsageBatch('chat', [])).toEqual([]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: [{ id: 'summary', observed_count: 2 }], error: null });
    const item = { wordId: 'word', conversationId: 'chat', forms: ['bank'], observedCount: 2,
      correctUseCount: 2, correctionCount: 0, usedAt: '2026-10-20T10:00:00Z', desiredSenseUses: 0,
      occurrences: [{ id: 'occ:one', correct: true }] };
    expect(await client.recordKnownVocabularyUsageBatch('chat', [item])).toEqual([{ id: 'summary', fields: { observed_count: 2 } }]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('record_known_vocabulary_usage_batch', {
      p_conversation_id: 'chat', p_items: [{ wordId: 'word', forms: ['bank'], observedCount: 2,
        correctUseCount: 2, correctionCount: 0, usedAt: item.usedAt, firstUsedAt: item.usedAt, occurrences: item.occurrences }],
    });
  });

  it("listRecords returns {id, fields} and stringifies jsonb columns", async () => {
    mocks.from.mockReturnValue(makeBuilder({
      data: [{ id: "uuid-1", legacy_id: "rec1", lemma: "hola", forms_json: ["hola", "holas"], total_uses: 3, created_at: null }],
      error: null
    }));
    const client = makeClient();
    const records = await client.listRecords("words");
    expect(mocks.from).toHaveBeenCalledWith("words");
    expect(records).toEqual([
      {
        id: "uuid-1",
        createdTime: undefined,
        fields: { lemma: "hola", forms_json: "[\"hola\",\"holas\"]", total_uses: 3, created_at: null }
      }
    ]);
    expect(records[0].fields).not.toHaveProperty("legacy_id");
  });

  it("createRecord parses JSON strings into jsonb and converts empty strings to null", async () => {
    const builder = makeBuilder({ data: { id: "uuid-9", payload: { a: 1 }, event_name: "evt", created_at: "2026-08-12T00:00:00Z" }, error: null });
    mocks.from.mockReturnValue(builder);
    const client = makeClient();
    await client.createRecord("appEvents", { event_name: "evt", payload: "{\"a\":1}", user_id: "" });
    expect(builder.insert).toHaveBeenCalledWith({ event_name: "evt", payload: { a: 1 }, user_id: null });
  });

  it("inserts a flashcard deck in one request and preserves returned record IDs", async () => {
    const builder = makeBuilder({ data: [
      { id: "card-2", initial_position: 1, accepted_answers: ["dos"] },
      { id: "card-1", initial_position: 0, accepted_answers: ["um"] }
    ], error: null });
    mocks.from.mockReturnValue(builder);
    const records = await makeClient().createFlashcardRecords([
      { initial_position: 0, accepted_answers: '["um"]' },
      { initial_position: 1, accepted_answers: '["dos"]' }
    ]);
    expect(builder.insert).toHaveBeenCalledTimes(1);
    expect(builder.insert).toHaveBeenCalledWith([
      { initial_position: 0, accepted_answers: ["um"] },
      { initial_position: 1, accepted_answers: ["dos"] }
    ]);
    expect(records.map((record) => record.id)).toEqual(["card-2", "card-1"]);
  });

  it("createRecord rejects invalid JSON strings for jsonb columns", async () => {
    mocks.from.mockReturnValue(makeBuilder({ data: null, error: null }));
    const client = makeClient();
    await expect(client.createRecord("appEvents", { event_name: "evt", payload: "{not json" })).rejects.toThrow(/Invalid JSON/);
  });

  it("getRecord falls back to legacy_id for non-uuid ids", async () => {
    const builder = makeBuilder({ data: [{ id: "uuid-1", legacy_id: "recABC", name: "Personal" }], error: null });
    mocks.from.mockReturnValue(builder);
    const client = makeClient();
    const record = await client.getRecord("users", "recABC");
    expect(builder.eq).toHaveBeenCalledWith("legacy_id", "recABC");
    expect(record).toEqual({ id: "uuid-1", createdTime: undefined, fields: { name: "Personal" } });
  });

  it("getRecord throws 404 TeableRequestError when missing", async () => {
    mocks.from.mockReturnValue(makeBuilder({ data: [], error: null }));
    const client = makeClient();
    await expect(client.getRecord("users", "00000000-0000-0000-0000-000000000000")).rejects.toThrow(/not found/);
  });

  it("activates a practice session only while it is still preparing and owned by the profile", async () => {
    const builder = makeBuilder({ data: [], error: null });
    mocks.from.mockReturnValue(builder);
    const updated = await makeClient().updatePracticeSessionIfStatus("session", "owner", "profile", "preparing", { status: "active" });
    expect(updated).toBeNull();
    expect(builder.update).toHaveBeenCalledWith({ status: "active" });
    expect(builder.eq).toHaveBeenCalledWith("id", "session");
    expect(builder.eq).toHaveBeenCalledWith("user_id", "owner");
    expect(builder.eq).toHaveBeenCalledWith("language_profile_id", "profile");
    expect(builder.eq).toHaveBeenCalledWith("status", "preparing");
  });

  it("listRecordsWhereAll maps empty-string filters to IS NULL", async () => {
    const builder = makeBuilder({ data: [], error: null });
    mocks.from.mockReturnValue(builder);
    const client = makeClient();
    await client.listRecordsWhereAll("messages", [
      { field: "conversation_id", value: "uuid-1" },
      { field: "channel", value: "" }
    ]);
    expect(builder.eq).toHaveBeenCalledWith("conversation_id", "uuid-1");
    expect(builder.is).toHaveBeenCalledWith("channel", null);
  });

  it("round09 reads the complete scoped spelling inventory beyond the first thousand rows", async () => {
    const first = makeBuilder({ data: Array.from({ length: 1000 }, (_, index) => ({ id: `fixture-${index}`, lemma: `synthetic${index}` })), error: null });
    const second = makeBuilder({ data: [{ id: 'fixture-frutas', lemma: 'frutas' }], error: null });
    mocks.from.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const rows = await makeClient().listRecordsWhereAll('words', [{ field: 'user_id', value: 'fixture-owner' }, { field: 'language_profile_id', value: 'fixture-profile' }]);
    expect(rows).toHaveLength(1001);
    expect(rows.at(-1)?.fields.lemma).toBe('frutas');
    expect(first.range).toHaveBeenCalledWith(0, 999);
    expect(second.range).toHaveBeenCalledWith(1000, 1999);
    for (const page of [first, second]) {
      expect(page.eq).toHaveBeenCalledWith('user_id', 'fixture-owner');
      expect(page.eq).toHaveBeenCalledWith('language_profile_id', 'fixture-profile');
      expect(page.order).toHaveBeenCalledWith('id', { ascending: true });
    }
  });

  it("limits live session reads in SQL instead of paging through history", async () => {
    const builder = makeBuilder({ data: [], error: null });
    mocks.from.mockReturnValue(builder);
    await makeClient().listRecordsWhereAll("practiceSessions", [
      { field: "user_id", value: "owner" },
      { field: "language_profile_id", value: "profile" },
      { field: "type", value: "new_words" },
    ], { statusIn: ["active", "preparing", "failed"], orderBy: "started_at", ascending: false, limit: 1 });
    expect(builder.in).toHaveBeenCalledWith("status", ["active", "preparing", "failed"]);
    expect(builder.order).toHaveBeenCalledWith("started_at", { ascending: false });
    expect(builder.range).toHaveBeenCalledWith(0, 0);
  });

  it("createEvent stringifies payload like the Teable client", async () => {
    const builder = makeBuilder({ data: { id: "uuid-e", event_name: "test", payload: {}, created_at: "2026-08-12T00:00:00Z" }, error: null });
    mocks.from.mockReturnValue(builder);
    const client = makeClient();
    await client.createEvent("uuid-user", "test", { hello: "world" });
    expect(builder.insert).toHaveBeenCalledWith({
      user_id: "uuid-user",
      event_name: "test",
      payload: { hello: "world" },
      created_at: expect.any(String)
    });
  });

  it("wraps supabase errors into TeableRequestError with status 502", async () => {
    mocks.from.mockReturnValue(makeBuilder({ data: null, error: { message: "permission denied" } }));
    const client = makeClient();
    await expect(client.listRecords("users")).rejects.toThrow(/permission denied/);
  });

  it("maps unique-violation errors (23505) to status 409", async () => {
    mocks.from.mockReturnValue(makeBuilder({ data: null, error: { code: "23505", message: "duplicate key" } }));
    const client = makeClient();
    const error = await client.createRecord("wordSenses", { sense_key: "word::sense" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TeableRequestError);
    expect((error as TeableRequestError).status).toBe(409);
    expect((error as TeableRequestError).message).toMatch(/duplicate key/);
  });

  it("maps no-rows errors (PGRST116) to status 404", async () => {
    mocks.from.mockReturnValue(makeBuilder({ data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } }));
    const client = makeClient();
    const error = await client.updateRecord("users", "00000000-0000-0000-0000-000000000000", { name: "x" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TeableRequestError);
    expect((error as TeableRequestError).status).toBe(404);
  });

  it("transports the durable new-words completion claim through one RPC", async () => {
    const result = { score: 100, sentenceCount: 2 };
    const effectsPlan = {
      baseXp: { amount: 20, reason: "new_words" }, achievementXp: 25, questAwards: [], achievements: [],
      feedback: { dateKey: "2026-09-12", timeZone: "UTC", wordCount: 2 }, completionEvent: { session_id: "session-1" },
    };
    mocks.rpc.mockResolvedValue({ data: { status: "effects_pending", result }, error: null });
    const client = makeClient();
    await expect(client.claimNewWordsCompletion({
      sessionId: "session-1", profileId: "profile-1", clientCompletionId: "complete-1",
      result, endedAt: "2026-09-12T12:00:00.000Z", durationSeconds: 60, sentenceCount: 2,
      correctSentences: 2, score: 100, newSensesAdded: 0, effectsPlan,
    })).resolves.toEqual({ status: "effects_pending", result });
    expect(mocks.rpc).toHaveBeenCalledWith("claim_new_words_completion", expect.objectContaining({
      p_session_id: "session-1", p_client_completion_id: "complete-1", p_result: result, p_effects_plan: effectsPlan,
    }));
    expect(mocks.rpc.mock.calls.at(-1)?.[1]).not.toHaveProperty("p_user_id");
  });

  it("sends a new-words completion through the atomic claim-and-effects RPC", async () => {
    mocks.rpc.mockResolvedValue({ data: { status: "effects_completed", result: { score: 100 } }, error: null });
    const result = await makeClient().completeNewWordsPracticeDurably({
      sessionId: "session-1", profileId: "profile-1", clientCompletionId: "complete-1",
      result: { score: 100 }, endedAt: "2026-09-12T12:00:00.000Z", durationSeconds: 60,
      sentenceCount: 2, correctSentences: 2, score: 100, newSensesAdded: 0,
      effectsPlan: { baseXp: { amount: 20, reason: "new_words" }, achievementXp: 25,
        questAwards: [], achievements: [], feedback: { dateKey: "2026-09-12", timeZone: "UTC", wordCount: 2 }, completionEvent: {} },
    });
    expect(result.status).toBe("effects_completed");
    expect(mocks.rpc).toHaveBeenCalledWith("complete_new_words_practice_durable", expect.objectContaining({
      p_session_id: "session-1", p_client_completion_id: "complete-1", p_sentence_count: 2,
    }));
  });

  it("transports the atomic effects finalizer and returns only effects_completed", async () => {
    const result = { score: 100, sentenceCount: 2 };
    mocks.rpc.mockResolvedValue({ data: { status: "effects_completed", result }, error: null });
    const client = makeClient();
    await expect(client.finalizeNewWordsCompletionEffects({
      sessionId: "session-1", profileId: "profile-1", clientCompletionId: "complete-1",
    })).resolves.toEqual({ status: "effects_completed", result });
    expect(mocks.rpc).toHaveBeenCalledWith("finalize_new_words_completion_effects", {
      p_session_id: "session-1", p_language_profile_id: "profile-1", p_client_completion_id: "complete-1",
    });
  });

  it("transports only opaque flashcard operation ids without bearer-controlled effects", async () => {
    const result = { score: 100, presentationCount: 2 };
    mocks.rpc.mockResolvedValueOnce({ data: { status: "effects_completed", result }, error: null });
    const client = makeClient();
    await client.completeFlashcardPracticeDurably({
      sessionId: "session-1", profileId: "profile-1", clientCompletionId: "complete-1",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("complete_flashcard_practice_durable", {
      p_session_id: "session-1", p_language_profile_id: "profile-1", p_client_completion_id: "complete-1",
    });
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_user_id");
    expect(JSON.stringify(mocks.rpc.mock.calls[0][1])).not.toMatch(/score|result|effect|review|xp|quest|achievement/i);
  });

  it("records a flashcard attempt only through the locked durable RPC", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { status: "recorded", attempt: { id: "attempt-1", fields: { final_rating: "good" } } }, error: null });
    const client = makeClient();
    await expect(client.recordFlashcardAttemptDurably({
      sessionId: "session-1", profileId: "profile-1", clientAttemptId: "attempt-client-1",
      cardId: "card-1", presentationNumber: 1, userAnswer: "hola", rating: "good", forgot: false,
      usedSpeech: true, responseTimeMs: 1200, audioReplayCount: 1, usedSlowAudio: false, audioFailed: false,
    })).resolves.toMatchObject({ status: "recorded", attempt: { id: "attempt-1" } });
    expect(mocks.rpc).toHaveBeenCalledWith("record_flashcard_attempt", expect.objectContaining({
      p_session_id: "session-1", p_language_profile_id: "profile-1", p_client_attempt_id: "attempt-client-1",
      p_card_id: "card-1", p_presentation_number: 1,
    }));
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("undoes through the same durable session boundary", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { status: "undone", cardId: "card-1", presentationNumber: 1 }, error: null });
    const client = makeClient();
    await expect(client.undoFlashcardAttemptDurably({ sessionId: "session-1", profileId: "profile-1", operationId: "undo-operation-1" }))
      .resolves.toEqual({ status: "undone", cardId: "card-1", presentationNumber: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith("undo_flashcard_attempt_durable", {
      p_session_id: "session-1", p_language_profile_id: "profile-1", p_operation_id: "undo-operation-1",
    });
  });

  it("routes the complete Task 8 attempt effect through one atomic RPC", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { status: "recorded", attempt: { id: "attempt-new-words", fields: { client_attempt_id: "new-words-attempt-1", review_applied: true } } }, error: null });
    const client = makeClient();
    await expect(client.createRecord("flashcardAttempts", {
      practice_session_id: "session-new-words", flashcard_id: "sentence-1", client_attempt_id: "new-words-attempt-1",
    })).resolves.toMatchObject({ fields: { review_applied: true } });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "record_new_words_attempt_durable", { p_fields: expect.objectContaining({ client_attempt_id: "new-words-attempt-1" }) });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("returns an existing Task 8 attempt only after the durable RPC completed its effects", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { status: "existing", attempt: { id: "winner", fields: {
      client_attempt_id: "stable-id", judgment_json: { verdict: "incorrect", feedback: "winner" },
    } } }, error: null });
    const client = makeClient();
    await expect(client.createRecord("flashcardAttempts", {
      practice_session_id: "session-new-words", flashcard_id: "sentence-1", client_attempt_id: "stable-id",
    })).resolves.toMatchObject({ id: "winner", fields: {
      client_attempt_id: "stable-id", judgment_json: JSON.stringify({ verdict: "incorrect", feedback: "winner" }),
    } });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("deletes one profile's learning history through the authenticated durable RPC", async () => {
    const result = {
      deleted: { flashcardAttempts: 1, words: 2 },
      preserved: ["user_profile", "language_preferences", "other_language_profiles", "connection_settings"],
    };
    mocks.rpc.mockResolvedValueOnce({ data: result, error: null });
    const client = makeClient();
    await expect(client.deleteLearningHistoryDurably({
      profileId: "profile-1",
      confirmationToken: "challenge-1",
      confirmationPhrase: "LIMPAR HISTORICO",
    })).resolves.toEqual(result);
    expect(mocks.rpc).toHaveBeenCalledWith("delete_learning_history_durable", {
      p_language_profile_id: "profile-1",
      p_confirmation_token: "challenge-1",
      p_confirmation_phrase: "LIMPAR HISTORICO",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
