// tests/unit/new-words-session.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createChatCompletion, client, RequestError } = vi.hoisted(() => {
  class RequestError extends Error {
    constructor(message: string, public status: number) { super(message); }
  }
  return {
    createChatCompletion: vi.fn(),
    RequestError,
    client: {
      records: new Map<string, { id: string; fields: Record<string, unknown> }>(),
      seq: 0,
      enforceUniqueAttempts: false,
      events: [] as string[],
      reviewMarks: 0,
      batchCalls: 0,
      incompleteBatchOnce: false,
      loseAttemptResponseOnce: false,
      reset() {
        this.records.clear();
        this.seq = 0;
        this.enforceUniqueAttempts = false;
        this.events = [];
        this.reviewMarks = 0;
        this.loseAttemptResponseOnce = false;
        this.batchCalls = 0;
        this.incompleteBatchOnce = false;
      },
      async createRecord(table: string, fields: Record<string, unknown>) {
        if (table === "practiceSessions") {
          fields.user_id ??= "user-1";
          fields.language_profile_id ??= "profile-1";
        }
        if (table === "flashcardAttempts" && this.enforceUniqueAttempts) {
          const duplicate = [...this.records.values()].find((record) =>
            record.fields.practice_session_id === fields.practice_session_id
            && record.fields.client_attempt_id === fields.client_attempt_id
          );
          if (duplicate) throw new RequestError("duplicate attempt", 409);
        }
        const id = `${table}-${++this.seq}`;
        if (table === "flashcardAttempts") {
          fields.review_applied = true;
          this.reviewMarks += 1;
          this.events.push("new_words_attempt_judged");
        }
        this.records.set(id, { id, fields });
        if (table === "flashcardAttempts" && this.loseAttemptResponseOnce) {
          this.loseAttemptResponseOnce = false;
          throw new RequestError("response lost after atomic commit", 502);
        }
        return { id, fields };
      },
      async updateRecord(_table: string, id: string, fields: Record<string, unknown>) {
        const record = this.records.get(id);
        if (!record) throw new Error("not found");
        Object.assign(record.fields, fields);
        return record;
      },
      async updatePracticeSessionIfStatus(id: string, userId: string, profileId: string, expectedStatus: string, fields: Record<string, unknown>) {
        const record = this.records.get(id);
        if (!record || record.fields.user_id !== userId || record.fields.language_profile_id !== profileId
          || record.fields.status !== expectedStatus) return null;
        Object.assign(record.fields, fields);
        return record;
      },
      async getRecord(_table: string, id: string) {
        const record = this.records.get(id);
        if (!record) throw new RequestError("not found", 404);
        return record;
      },
      async createFlashcardRecords(fields: Record<string, unknown>[]) {
        this.batchCalls += 1;
        const records = await Promise.all(fields.map((item) => this.createRecord("flashcards", item)));
        if (this.incompleteBatchOnce) { this.incompleteBatchOnce = false; return records.slice(0, -1); }
        return records;
      },
      async listRecordsWhereIn(_table: string, field: string, values: string[]) {
        return [...this.records.values()].filter((record) => values.includes(String(field === "id" ? record.id : record.fields[field])));
      },
      async claimNewWordsGenerationJob() { return { status: "claimed", leaseId: "lease-test" }; },
      async setNewWordsGenerationStage() { return true; },
      async getNewWordsGenerationStage() { return "generating"; },
      async failNewWordsGenerationJob(sessionId: string, _profileId: string, _leaseId: string, reason: string) {
        const record = this.records.get(sessionId);
        if (!record || record.fields.status !== "preparing") return false;
        Object.assign(record.fields, { status: "failed", focus: JSON.stringify({ ...JSON.parse(String(record.fields.focus)), failed: true, failedReason: reason }) });
        return true;
      },
      async listRecordsWhereAll(table: string) {
        return [...this.records.values()].filter((record) => record.id.startsWith(`${table}-`)) as never;
      },
      async listRecords() { return [] as never; },
      async listRecordsWhere(table: string, field: string, value: string) {
        return [...this.records.values()].filter((record) => record.id.startsWith(`${table}-`) && record.fields[field] === value) as never;
      },
      async createEvent(_userId: string, eventName: string) { this.events.push(eventName); }
    }
  };
});

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/supabase/client", () => ({ getTeableClient: () => client, TeableRequestError: RequestError }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: async () => ({ id: "user-1", fields: { timezone: "UTC" } }),
  getActiveLanguageProfile: async () => ({ id: "profile-1", fields: { language_code: "en", language_name: "Inglês", level: "Intermediário (B1)" } }),
  getDailyNewCardsQuota: () => 10
}));
vi.mock("../../lib/kokoro/cache", () => ({ warmCachedSpeech: vi.fn(async () => undefined) }));

import { generateNewWordsDeck, getActiveNewWordsPractice, judgeNewWordsAttempt, startNewWordsPractice } from "../../lib/learning/new-words";
import { validateNewWordsBundle } from "../../lib/learning/new-words-validation";

function bundleWord(lemma: string, translation: string) {
  return {
    lemma,
    translation,
    part_of_speech: "noun",
    sentences: [
      { text: `I like ${lemma} today`, translation: `Eu gosto de ${translation} hoje` },
      { text: `The ${lemma} is good`, translation: `O ${translation} é bom` },
      { text: `We need ${lemma} now`, translation: `Nós precisamos de ${translation} agora` }
    ]
  };
}

describe("palavras novas simplificado (1 chamada IA + 3 frases)", () => {
  beforeEach(() => {
    client.reset();
    createChatCompletion.mockReset();
  });

  it("gera uma sessão completa de 3 palavras com 3 frases cada em 1 única chamada de IA", async () => {
    createChatCompletion.mockResolvedValueOnce({
      content: JSON.stringify({
        words: [
          bundleWord("bread", "pão"),
          bundleWord("window", "janela"),
          bundleWord("bridge", "ponte")
        ]
      }),
      tokensUsed: 320
    });

    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);

    expect(createChatCompletion).toHaveBeenCalledTimes(1);
    const session = client.records.get(sessionId);
    expect(session?.fields.status).toBe("active");
    expect(session?.fields.selected_word_count).toBe(3);
    expect(session?.fields.unique_card_count).toBe(9);
    expect(client.batchCalls).toBe(1);

    const active = await getActiveNewWordsPractice();
    expect(active && !active.preparing && !active.failed).toBe(true);
    if (active && !active.preparing && !active.failed) {
      expect(active.words).toHaveLength(3);
      expect(active.sentences).toHaveLength(9);
    }
  });

  it("nunca cria palavra órfã no banco se ela vier sem frases válidas", async () => {
    createChatCompletion
      .mockResolvedValueOnce({
        content: JSON.stringify({
          words: [
            { lemma: "orphan", translation: "órfão", part_of_speech: "noun", sentences: [{ text: "no target here", translation: "sem alvo" }] },
            bundleWord("bread", "pão")
          ]
        })
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({ words: [bundleWord("bridge", "ponte")] })
      });

    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);

    const savedWords = [...client.records.values()].filter((record) => record.id.startsWith("words-"));
    expect(savedWords.map((record) => record.fields.lemma)).toEqual(["bread", "bridge"]);
    expect(savedWords.some((record) => record.fields.lemma === "orphan")).toBe(false);
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
  });

  it("marca sessão como failed quando nenhuma palavra válida é retornada", async () => {
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({ words: [] }) });

    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);

    const session = client.records.get(sessionId);
    expect(session?.fields.status).toBe("failed");
    const active = await getActiveNewWordsPractice();
    expect(active).toMatchObject({ preparing: false, failed: true, sessionId });
  });

  it("não reativa sessão abandonada entre o fim da geração e a ativação", async () => {
    createChatCompletion.mockResolvedValueOnce({
      content: JSON.stringify({ words: [bundleWord("bread", "pão")] })
    });
    const { sessionId } = await startNewWordsPractice({ count: 1 });
    const originalUpdate = client.updatePracticeSessionIfStatus.bind(client);
    client.updatePracticeSessionIfStatus = async (...args) => {
      const rec = client.records.get(sessionId);
      if (rec) rec.fields.status = "abandoned";
      return originalUpdate(...args);
    };
    try {
      await generateNewWordsDeck(sessionId);
      expect(client.records.get(sessionId)?.fields.status).toBe("abandoned");
    } finally {
      client.updatePracticeSessionIfStatus = originalUpdate;
    }
  });

  it("julga match exato sem chamar a IA e faz consulta escopada apenas à sessão", async () => {
    createChatCompletion.mockResolvedValueOnce({
      content: JSON.stringify({ words: [bundleWord("bread", "pão")] })
    });
    const { sessionId } = await startNewWordsPractice({ count: 1 });
    await generateNewWordsDeck(sessionId);
    createChatCompletion.mockReset();

    const active = await getActiveNewWordsPractice();
    expect(active && !active.preparing && !active.failed).toBe(true);
    if (!active || active.preparing || active.failed) return;

    const firstSentence = active.sentences[0];
    const result = await judgeNewWordsAttempt({
      sessionId,
      sentenceId: firstSentence.id,
      clientAttemptId: "attempt-exact-001",
      userTranslation: firstSentence.translation,
      responseTimeMs: 900
    });

    expect(result.judgment.verdict).toBe("correct");
    expect(result.senseCreated).toBe(false);
    expect(createChatCompletion).not.toHaveBeenCalled();
  });

  it("validateNewWordsBundle descarta palavras já presentes no banco e aceita flexões simples", () => {
    const validated = validateNewWordsBundle([
      bundleWord("bread", "pão"),
      {
        lemma: "travel",
        translation: "viajar",
        part_of_speech: "verb",
        sentences: [
          { text: "She traveled yesterday with friends", translation: "Ela viajou ontem com amigos" },
          { text: "We travel every summer", translation: "Nós viajamos todo verão" },
          { text: "They are traveling now", translation: "Eles estão viajando agora" }
        ]
      }
    ], [{ lemma: "bread", displayText: "bread" }], 3);

    expect(validated.words).toHaveLength(1);
    expect(validated.words[0].lemma).toBe("travel");
    expect(validated.words[0].sentences).toHaveLength(3);
  });
});
