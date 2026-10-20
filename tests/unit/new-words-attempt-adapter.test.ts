import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const harness = vi.hoisted(() => ({
  adapter: undefined as unknown,
  createChatCompletion: vi.fn(),
}));

vi.mock("../../lib/ai/client", () => ({ createChatCompletion: harness.createChatCompletion }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: async () => ({ id: "user-1", fields: { timezone: "UTC" } }),
  getActiveLanguageProfile: async () => ({
    id: "profile-1",
    fields: { language_code: "en", language_name: "Inglês", level: "Intermediário (B1)" },
  }),
}));
vi.mock("../../lib/supabase/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/supabase/client")>();
  return { ...actual, getTeableClient: () => harness.adapter };
});

import { judgeNewWordsAttempt } from "../../lib/learning/new-words";
import { createSupabaseTeableClient } from "../../lib/supabase/client";

class ReadBuilder implements PromiseLike<{ data: Row[]; error: null }> {
  private filters: Array<(row: Row) => boolean> = [];
  private from = 0;
  private to = Number.POSITIVE_INFINITY;

  constructor(private readonly rows: Row[]) {}

  select() { return this; }
  order() { return this; }
  limit(count: number) { this.to = this.from + count - 1; return this; }
  range(from: number, to: number) { this.from = from; this.to = to; return this; }
  eq(field: string, value: unknown) { this.filters.push((row) => row[field] === value); return this; }
  is(field: string, value: unknown) { this.filters.push((row) => row[field] === value); return this; }

  then<TResult1 = { data: Row[]; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    const data = this.rows.filter((row) => this.filters.every((filter) => filter(row))).slice(this.from, this.to + 1);
    return Promise.resolve({ data, error: null }).then(onfulfilled ?? undefined, onrejected ?? undefined);
  }
}

function makeDatabase() {
  const tables: Record<string, Row[]> = {
    practice_sessions: [{
      id: "session-1", user_id: "user-1", language_profile_id: "profile-1", type: "new_words", status: "active",
      focus: JSON.stringify({ count: 1 }), started_at: "2026-09-12T12:00:00.000Z", created_at: "2026-09-12T12:00:00.000Z",
    }],
    flashcards: [{
      id: "sentence-1", user_id: "user-1", practice_session_id: "session-1", card_type: "translation",
      target_word_id: "word-1", target_sense_id: "sense-1", prompt: "I eat bread", sentence: "I eat bread",
      audio_text: "I eat bread", expected_answer: "eu como pão", translation: "eu como pão", initial_position: 0,
    }],
    words: [{
      id: "word-1", user_id: "user-1", language_profile_id: "profile-1", lemma: "bread", display_text: "bread", translation: "pão",
    }],
    word_senses: [{
      id: "sense-1", user_id: "user-1", language_profile_id: "profile-1", word_id: "word-1", translation: "pão",
      review_state: "new", familiarity_score: 0, review_interval_days: 1, review_ease: 2.3, review_streak: 0,
      lapse_count: 0, learning_step: 0,
    }],
    flashcard_attempts: [],
  };
  const statuses: string[] = [];
  let effects = 0;
  let events = 0;
  let loseResponseOnce = false;
  let lock = Promise.resolve();

  const db = {
    from(table: string) { return new ReadBuilder(tables[table] ?? []); },
    async rpc(name: string, args: { p_fields: Row }) {
      if (name !== "record_new_words_attempt_durable") throw new Error(`RPC inesperada: ${name}`);
      let release!: () => void;
      const previous = lock;
      lock = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        const supplied = args.p_fields;
        let attempt = tables.flashcard_attempts.find((row) => (
          row.practice_session_id === supplied.practice_session_id
          && row.client_attempt_id === supplied.client_attempt_id
        ));
        const status = attempt ? "existing" : "recorded";
        if (!attempt) {
          attempt = {
            id: "attempt-winner", ...supplied, review_applied: true, resulting_review_state: "learning",
          };
          tables.flashcard_attempts.push(attempt);
          effects += 1;
          events += 1;
        }
        statuses.push(status);
        if (loseResponseOnce) {
          loseResponseOnce = false;
          return { data: null, error: { message: "fetch failed after commit" } };
        }
        const { id, ...fields } = attempt;
        return { data: { status, attempt: { id, fields } }, error: null };
      } finally {
        release();
      }
    },
  };

  return {
    db,
    tables,
    statuses,
    get effects() { return effects; },
    get events() { return events; },
    loseNextResponse() { loseResponseOnce = true; },
  };
}

describe("Task 8 attempt through the real Supabase adapter", () => {
  beforeEach(() => {
    harness.createChatCompletion.mockReset();
  });

  it("persists consistent accent feedback without another AI request", async () => {
    const state = makeDatabase();
    Object.assign(state.tables.flashcards[0], {
      prompt: "We study at the library.", sentence: "We study at the library.",
      expected_answer: "Nós estudamos na biblioteca.", translation: "Nós estudamos na biblioteca.",
    });
    harness.adapter = createSupabaseTeableClient(state.db as never);
    harness.createChatCompletion.mockResolvedValue({ content: JSON.stringify({
      verdict: "minor_error", feedback: "Escreva Nós sem o s.", corrected_translation: "Nós estudamos na biblioteca.",
    }) });
    const result = await judgeNewWordsAttempt({
      sessionId: "session-1", sentenceId: "sentence-1", clientAttemptId: "accent-attempt-001",
      userTranslation: "Nos estudamos na biblioteca.", responseTimeMs: 1200,
    });
    expect(result.judgment).toMatchObject({
      verdict: "minor_error", correctedTranslation: "Nós estudamos na biblioteca.",
      feedback: "Confira os sinais diacríticos na tradução corrigida.",
    });
    expect(state.tables.flashcard_attempts[0].judgment_json).toMatchObject(result.judgment);
    expect(harness.createChatCompletion).toHaveBeenCalledTimes(1);
    expect(harness.createChatCompletion.mock.calls[0][0][0].content).toContain('a letra s permanece');
  });

  it("returns the persisted winner to concurrent callers with divergent AI judgments", async () => {
    const state = makeDatabase();
    harness.adapter = createSupabaseTeableClient(state.db as never);
    harness.createChatCompletion
      .mockResolvedValueOnce({ content: JSON.stringify({ verdict: "incorrect", feedback: "feedback A", corrected_translation: "eu como pão" }) })
      .mockResolvedValueOnce({ content: JSON.stringify({ verdict: "acceptable", feedback: "feedback B", corrected_translation: "eu como o pão" }) });
    const input = {
      sessionId: "session-1", sentenceId: "sentence-1", clientAttemptId: "same-attempt-001",
      userTranslation: "resposta ambígua", responseTimeMs: 1834, usedSpeech: true, audioReplayCount: 2,
      usedSlowAudio: true, audioFailed: false,
    };

    const responses = await Promise.all([judgeNewWordsAttempt(input), judgeNewWordsAttempt(input)]);
    const persisted = state.tables.flashcard_attempts[0];
    const persistedJudgment = persisted.judgment_json as Record<string, unknown>;
    const publicJudgment = { ...persistedJudgment };
    delete publicJudgment._senseCreated;

    expect(state.statuses.sort()).toEqual(["existing", "recorded"]);
    expect(responses[1]).toEqual(responses[0]);
    expect(responses[0]).toEqual({
      sentenceId: persisted.flashcard_id,
      clientAttemptId: persisted.client_attempt_id,
      judgment: publicJudgment,
      rating: persisted.final_rating,
      senseCreated: persistedJudgment._senseCreated === true,
    });
    expect(persisted).toMatchObject({
      response_time_ms: 1834, used_speech: true, audio_replay_count: 2, used_slow_audio: true,
      audio_failed: false, review_applied: true, resulting_review_state: "learning",
    });
    expect(state.effects).toBe(1);
    expect(state.events).toBe(1);
  });

  it("rereads the committed winner after a lost RPC response without repeating effects", async () => {
    const state = makeDatabase();
    harness.adapter = createSupabaseTeableClient(state.db as never);
    harness.createChatCompletion.mockResolvedValue({
      content: JSON.stringify({ verdict: "incorrect", feedback: "persistido", corrected_translation: "eu como pão" }),
    });
    const input = {
      sessionId: "session-1", sentenceId: "sentence-1", clientAttemptId: "lost-response-001",
      userTranslation: "resposta ambígua", responseTimeMs: 900,
    };

    state.loseNextResponse();
    await expect(judgeNewWordsAttempt(input)).rejects.toMatchObject({ status: 502 });
    const retry = await judgeNewWordsAttempt(input);
    const persisted = state.tables.flashcard_attempts[0];
    const publicJudgment = { ...persisted.judgment_json as Record<string, unknown> };
    delete publicJudgment._senseCreated;

    expect(retry).toEqual({
      sentenceId: persisted.flashcard_id,
      clientAttemptId: persisted.client_attempt_id,
      judgment: publicJudgment,
      rating: persisted.final_rating,
      senseCreated: false,
    });
    expect(harness.createChatCompletion).toHaveBeenCalledTimes(1);
    expect(state.effects).toBe(1);
    expect(state.events).toBe(1);
    expect(state.tables.flashcard_attempts).toHaveLength(1);
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
