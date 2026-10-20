// tests/unit/new-words-session.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// As fixtures de IA incluem as dicas contextuais exigidas na geração.
function sentenceResponse(value: unknown) {
  return JSON.stringify(value, (key, item) => key === "sentences" && Array.isArray(item)
    ? item.map((sentence) => ({ ...sentence, supportWords: sentence.text.toLowerCase().split(" ")
      .map((text: string) => ({ text, translation: `apoio: ${text}` })) })) : item);
}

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
    reservedInventory: [] as Array<Record<string, unknown>>,
    reset() { this.records.clear(); this.seq = 0; this.enforceUniqueAttempts = false; this.events = []; this.reviewMarks = 0; this.loseAttemptResponseOnce = false; this.batchCalls = 0; this.incompleteBatchOnce = false; this.reservedInventory = []; },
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
    async updateRecord(table: string, id: string, fields: Record<string, unknown>) {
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
    async reserveNewWordsInventory() { return this.reservedInventory; },
    async claimNewWordsGenerationJob() { return { status: "claimed", leaseId: "lease-test" }; },
    async setNewWordsGenerationStage() { return true; },
    async getNewWordsGenerationStage() { return "generating"; },
    async failNewWordsGenerationJob(sessionId: string, _profileId: string, _leaseId: string, reason: string) {
      const record = this.records.get(sessionId);
      if (!record || record.fields.status !== "preparing") return false;
      Object.assign(record.fields, { status: "failed", focus: JSON.stringify({ ...JSON.parse(String(record.fields.focus)), failed: true, failedReason: reason }) });
      return true;
    },
    async listRecordsWhereAll() { return [...this.records.values()] as never; },
    async listRecords() { return [] as never; },
    async listRecordsWhere(_table: string, field: string, value: string) {
      return [...this.records.values()].filter((record) => record.fields[field] === value) as never;
    },
    async createEvent(_userId: string, eventName: string) { this.events.push(eventName); }
  }
  };
});
vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/supabase/client", () => ({ getTeableClient: () => client, TeableRequestError: RequestError }));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: async () => ({ id: "user-1", fields: { timezone: "UTC" } }),
  getActiveLanguageProfile: async () => ({ id: "profile-1", fields: { language_code: "en", language_name: "Inglês", level: "Intermediário (B1)" } })
}));

import { validateGeneratedSentences } from "../../lib/learning/new-words-validation";

describe("geração de frases para palavras novas", () => {
  beforeEach(() => client.reset());

  it("usa somente frases validadas e respeita retries", async () => {
    const { generateSentencesForWords } = await import("../../lib/learning/new-words");
    createChatCompletion
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [{ text: "resposta lixo", translation: "x", word: "bread" }] }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "I eat bread", translation: "eu como pão", word: "bread" },
        { text: "bread is good", translation: "pão é bom", word: "bread" },
        { text: "want bread", translation: "quero pão", word: "bread" }
      ] }) });
    const result = await generateSentencesForWords([{ id: "w1", lemma: "bread" }], ["eat", "good", "want"], "Inglês", "B1");
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    expect(result.sentencesByWord.get("w1")).toHaveLength(3);
    expect(result.droppedWordIds).toEqual([]);
  });

  it("valida saída com validateGeneratedSentences (contrato compartilhado)", () => {
    const { sentencesByWord } = validateGeneratedSentences(
      [{ text: "bread is good", translation: "pão é bom", word: "bread" }],
      [{ id: "w1", lemma: "bread" }], ["good"]
    );
    expect(sentencesByWord.get("w1")?.[0].translation).toBe("pão é bom");
  });

  it("start cria a sessão em preparing e devolve na hora", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    const result = await startNewWordsPractice({ count: 8 });
    expect(result).toEqual({ sessionId: expect.any(String), status: "preparing", requestedWordCount: 8, nativeLanguageCode: "pt-BR", targetLanguageCode: "en", contentContractVersion: 1 });
    const session = client.records.get(result.sessionId);
    expect(session?.fields.type).toBe("new_words");
    expect(session?.fields.status).toBe("preparing");
    expect(JSON.parse(String(session?.fields.focus))).toEqual({ count: 8 });
  });

  it("persists opt-in curriculum policy while leaving legacy configuration empty", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    const result = await startNewWordsPractice({ count: 1, vocabularyLearningPolicy: "sense-curriculum-v1" });
    expect(JSON.parse(String(client.records.get(result.sessionId)?.fields.configuration_json))).toMatchObject({ vocabularyLearningPolicy: "sense-curriculum-v1", curriculumVersion: "vocabulary-curriculum-v1" });
  });

  it("rejects unknown learning policy before creating a session", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    await expect(startNewWordsPractice({ vocabularyLearningPolicy: "future-policy" })).rejects.toMatchObject({ status: 422 });
    expect(client.records.size).toBe(0);
  });

  it("teaches a new sense without changing primary or word metrics and skips legacy inventory", async () => {
    const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    const result = await startNewWordsPractice({ count: 1, vocabularyLearningPolicy: "sense-curriculum-v1" });
    for (let i = 0; i < 300; i++) await client.createRecord("words", { user_id: "user-1", language_profile_id: "profile-1", lemma: i === 0 ? "bank" : `word${i}`, display_text: i === 0 ? "bank" : `word${i}`, translation: i === 0 ? "banco" : `tradução${i}`, total_uses: 42 });
    const parent = [...client.records.values()].find(record => record.fields.lemma === "bank")!;
    const familiar = await client.createRecord("wordSenses", { user_id: "user-1", word_id: parent.id, translation: "banco", is_primary: true, sense_order: 1, total_uses: 42 });
    const previous = { ...parent.fields };
    const previousSense = { ...familiar.fields };
    const listing = vi.spyOn(client, 'listRecordsWhereAll').mockImplementation(async (table?: string) => [...client.records.values()].filter(record => record.id.startsWith(`${table}-`)) as never);
    const inventory = vi.spyOn(client, 'reserveNewWordsInventory');
    const texts = ['the bank is near', 'the bank is wide', 'the bank is wet', 'the bank is muddy', 'the bank is soft', 'the bank is green'];
    createChatCompletion.mockReset();
    createChatCompletion.mockResolvedValueOnce({ content: JSON.stringify({ target: { wordId: parent.id, translation: 'margem', part_of_speech: 'noun', explanation: 'Também significa margem de rio.', difficulty: 2 } }) })
      .mockResolvedValueOnce({ content: JSON.stringify({ sense_status: 'new_sense', matchedSenseId: null }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: texts.map(text => ({ text, translation: 'a margem', word: 'bank' })) }) })
      .mockResolvedValueOnce({ content: JSON.stringify({ sense_status: 'new_sense', matchedSenseId: null }) });
    await generateNewWordsDeck(result.sessionId);
    expect(client.records.get(result.sessionId)?.fields.status).toBe('active');
    expect(inventory).not.toHaveBeenCalled();
    expect(parent.fields).toEqual(previous);
    expect(familiar.fields).toEqual(previousSense);
    const added = [...client.records.values()].find(record => record.fields.word_id === parent.id && record.fields.translation === 'margem')!;
    expect(added.fields.is_primary).toBe(false);
    expect(added.fields.review_state).toBe('new');
    const cards = [...client.records.values()].filter(record => record.id.startsWith('flashcards-'));
    expect(cards).toHaveLength(6);
    expect(cards.every(card => card.fields.target_sense_id === added.id)).toBe(true);
    const resumed = await getActiveNewWordsPractice();
    expect(resumed && !resumed.preparing && !resumed.failed && resumed.words[0]).toMatchObject({ kind: 'new_sense', translation: 'margem', knownMeaning: 'banco', explanation: 'Também significa margem de rio.' });
    listing.mockRestore(); inventory.mockRestore();
  });

  it("curriculum registers an accented spelling beside a historical typo without sharing its sense", async () => {
    const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
    const { canonicalSenseKey, canonicalSurfaceSenseKey } = await import("../../lib/learning/word-senses");
    const result = await startNewWordsPractice({ count: 1, vocabularyLearningPolicy: "sense-curriculum-v1" });
    const typo = await client.createRecord("words", { user_id: "user-1", language_profile_id: "profile-1", lemma: "manana", display_text: "manana", translation: "amanhã" });
    const previous = await client.createRecord("wordSenses", { user_id: "user-1", word_id: typo.id, sense_key: canonicalSenseKey("user-1", "profile-1", "manana", "amanhã"), translation: "amanhã", is_primary: true });
    const listing = vi.spyOn(client, 'listRecordsWhereAll').mockImplementation(async (table?: string) => [...client.records.values()].filter(record => record.id.startsWith(`${table}-`)) as never);
    createChatCompletion.mockReset();
    createChatCompletion.mockImplementation(async (messages: Array<{content:string}>) => messages[0].content.includes('Escolha')
      ? { content: JSON.stringify({ words: [{ lemma: 'mañana', translation: 'amanhã', part_of_speech: 'noun' }] }) }
      : { content: sentenceResponse({ sentences: ['I say mañana', 'we say mañana', 'you say mañana', 'they say mañana', 'she says mañana', 'he says mañana'].map(text => ({ text, translation: 'eu digo amanhã', word: 'mañana' })) }) });
    try {
      await generateNewWordsDeck(result.sessionId);
      expect(client.records.get(result.sessionId)?.fields.status).toBe('active');
      const correct = [...client.records.values()].find(row => row.fields.lemma === 'mañana')!;
      const added = [...client.records.values()].find(row => row.fields.word_id === correct.id)!;
      expect(added.fields.sense_key).toBe(canonicalSurfaceSenseKey('user-1', 'profile-1', 'mañana', 'amanhã'));
      expect(added.fields.sense_key).not.toBe(previous.fields.sense_key);
      expect(previous.fields.word_id).toBe(typo.id);
      expect([...client.records.values()].filter(row => row.id.startsWith('flashcards-')).every(row => row.fields.target_sense_id === added.id)).toBe(true);
    } finally { listing.mockRestore(); }
  });

  it("never registers a new sense when six verified target exercises cannot be built", async () => {
    const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
    const result = await startNewWordsPractice({ count: 1, vocabularyLearningPolicy: "sense-curriculum-v1" });
    for (let i = 0; i < 300; i++) await client.createRecord("words", { user_id: "user-1", language_profile_id: "profile-1", lemma: i === 0 ? "bank" : `word${i}`, display_text: i === 0 ? "bank" : `word${i}`, translation: i === 0 ? "banco" : `tradução${i}`, total_uses: 0 });
    const parent = [...client.records.values()].find(record => record.fields.lemma === "bank")!;
    await client.createRecord("wordSenses", { user_id: "user-1", word_id: parent.id, translation: "banco", is_primary: true });
    const listing = vi.spyOn(client, 'listRecordsWhereAll').mockImplementation(async (table?: string) => [...client.records.values()].filter(record => record.id.startsWith(`${table}-`)) as never);
    createChatCompletion.mockReset();
    createChatCompletion.mockImplementation(async (_messages: unknown, options: { operation: string }) => {
      if (options.operation === 'new-words.sense-proposal') return { content: JSON.stringify({ target: { wordId: parent.id, translation: 'margem', explanation: 'Margem de rio, diferente de banco.', difficulty: 2 } }) };
      if (options.operation === 'new-words.sense-distinctness') return { content: JSON.stringify({ sense_status: 'new_sense', matchedSenseId: null }) };
      return { content: sentenceResponse({ words: [], sentences: [{ text: 'the bank is near', word: 'bank', translation: 'a margem fica perto' }] }) };
    });
    await generateNewWordsDeck(result.sessionId);
    expect([...client.records.values()].filter(record => record.id.startsWith('wordSenses-'))).toHaveLength(1);
    expect([...client.records.values()].some(record => record.fields.word_id === parent.id && record.fields.translation === 'margem')).toBe(false);
    listing.mockRestore();
  });

  it("aceita uma sessão de uma palavra e preserva a quantidade solicitada", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    const result = await startNewWordsPractice({ count: 1 });
    expect(result.requestedWordCount).toBe(1);
    const session = client.records.get(result.sessionId);
    expect(session?.fields.requested_word_count).toBe(1);
    expect(JSON.parse(String(session?.fields.focus))).toEqual({ count: 1 });
  });

  it("start recusa nova sessão (409) quando já existe uma em preparing", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    await startNewWordsPractice({ count: 3 });
    await expect(startNewWordsPractice({ count: 3 })).rejects.toMatchObject({ status: 409 });
  });

  it("usa frases reservadas e revalidadas sem chamar IA no toque", async () => {
    createChatCompletion.mockReset();
    client.reservedInventory = [
      { id: "cache-bread", lemma: "bread", translation: "pão", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I eat bread", translation: "eu como pão", word: "bread", supportWords: [{ text: "i", translation: "eu" }, { text: "eat", translation: "como" }] }] },
      { id: "cache-milk", lemma: "milk", translation: "leite", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I drink milk", translation: "eu bebo leite", word: "milk", supportWords: [{ text: "i", translation: "eu" }, { text: "drink", translation: "bebo" }] }] },
      { id: "cache-book", lemma: "book", translation: "livro", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I read book", translation: "eu leio livro", word: "book", supportWords: [{ text: "i", translation: "eu" }, { text: "read", translation: "leio" }] }] },
    ];
    const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);
    expect(client.records.get(sessionId)?.fields.status).toBe("active");
    expect(client.records.get(sessionId)?.fields.unique_card_count).toBe(3);
    expect(createChatCompletion).not.toHaveBeenCalled();
    const { getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    const active = await getActiveNewWordsPractice();
    expect(active && !active.preparing && !active.failed && active.sentences[0].supportWords)
      .toEqual([{ text: "i", translation: "eu" }, { text: "eat", translation: "como" }]);
  });

  it("descarta palavra do estoque que entrou no vocabulário e repõe sem repetição", async () => {
    createChatCompletion.mockReset();
    const known = await client.createRecord("words", { user_id: "user-1", language_profile_id: "profile-1",
      lemma: "bread", display_text: "bread", translation: "pão",
      canonical_key: JSON.stringify(["user-1", "profile-1", "bread"]) });
    client.reservedInventory = [
      { id: "cache-bread", lemma: "bread", translation: "pão", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I eat bread", translation: "eu como pão", word: "bread", supportWords: [{ text: "i", translation: "eu" }, { text: "eat", translation: "como" }] }] },
      { id: "cache-milk", lemma: "milk", translation: "leite", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I drink milk", translation: "eu bebo leite", word: "milk", supportWords: [{ text: "i", translation: "eu" }, { text: "drink", translation: "bebo" }] }] },
      { id: "cache-book", lemma: "book", translation: "livro", partOfSpeech: "noun",
        vocabularyVersion: "a".repeat(64), sentences: [{ text: "I read book", translation: "eu leio livro", word: "book", supportWords: [{ text: "i", translation: "eu" }, { text: "read", translation: "leio" }] }] },
    ];
    createChatCompletion
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "pear", translation: "pera", part_of_speech: "noun" }] }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [{ text: "I eat pear", translation: "eu como pera", word: "pear" }] }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [] }) });
    const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);
    expect(client.records.get(sessionId)?.fields.status).toBe("active");
    const cards = [...client.records.values()].filter((record) => record.fields.practice_session_id === sessionId);
    expect(cards).toHaveLength(3);
    expect(cards.some((card) => card.fields.target_word_id === known.id)).toBe(false);
    expect(createChatCompletion).toHaveBeenCalledTimes(3);
  });

  it("start recusa (409) com preparing recente de 1 minuto", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    const recent = new Date(Date.now() - 60_000).toISOString();
    await client.createRecord("practiceSessions", {
      type: "new_words", status: "preparing", focus: JSON.stringify({ count: 3 }), started_at: recent, created_at: recent
    });
    await expect(startNewWordsPractice({ count: 3 })).rejects.toMatchObject({ status: 409 });
  });

  it("start com preparing zumbi de 11 minutos marca failed e cria sessão nova", async () => {
    const { startNewWordsPractice } = await import("../../lib/learning/new-words");
    const stale = new Date(Date.now() - 11 * 60_000).toISOString();
    const zombie = await client.createRecord("practiceSessions", {
      type: "new_words", status: "preparing", focus: JSON.stringify({ count: 3 }), started_at: stale, created_at: stale
    });
    const result = await startNewWordsPractice({ count: 3 });
    expect(result.sessionId).not.toBe(zombie.id);
    expect(client.records.get(zombie.id)?.fields.status).toBe("failed");
    expect(client.records.get(result.sessionId)?.fields.status).toBe("preparing");
  });

  it("getActive com preparing zumbi de 11 minutos devolve failed:true e marca failed", async () => {
    const { getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    const stale = new Date(Date.now() - 11 * 60_000).toISOString();
    const zombie = await client.createRecord("practiceSessions", {
      type: "new_words", status: "preparing", focus: JSON.stringify({ count: 5 }), started_at: stale, created_at: stale
    });
    expect(await getActiveNewWordsPractice()).toMatchObject({ preparing: false, failed: true, sessionId: zombie.id });
    expect(client.records.get(zombie.id)?.fields.status).toBe("failed");
  });

  it("recompõe o pedido com a reposição quando a 1ª leva perde palavras", async () => {
    const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    createChatCompletion
      // 1ª leva: propõe 3 palavras para o pedido de 3.
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [
        { lemma: "bread", translation: "pão", part_of_speech: "noun" },
        { lemma: "rice", translation: "arroz", part_of_speech: "noun" },
        { lemma: "water", translation: "água", part_of_speech: "noun" }
      ] }) })
      // Frases da 1ª leva: só bread recebe frases válidas.
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "I eat bread", translation: "eu como pão", word: "bread" },
        { text: "bread is good", translation: "pão é bom", word: "bread" },
        { text: "want bread", translation: "quero pão", word: "bread" }
      ] }) })
      // 2ª rodada da 1ª leva: rice e water continuam sem frase válida.
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [] }) })
      // Reposição: propõe exatamente as 2 palavras em falta.
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [
        { lemma: "milk", translation: "leite", part_of_speech: "noun" },
        { lemma: "honey", translation: "mel", part_of_speech: "noun" }
      ] }) })
      // Frases da reposição: milk e honey completam o pedido.
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "milk is good", translation: "leite é bom", word: "milk" },
        { text: "I want milk", translation: "eu quero leite", word: "milk" },
        { text: "milk and bread", translation: "leite e pão", word: "milk" },
        { text: "honey is sweet", translation: "mel é doce", word: "honey" },
        { text: "I want honey", translation: "eu quero mel", word: "honey" },
        { text: "honey and milk", translation: "mel e leite", word: "honey" }
      ] }) });
    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);
    const session = client.records.get(sessionId);
    expect(session?.fields.status).toBe("active");
    expect(session?.fields.unique_card_count).toBe(9);
    expect(client.batchCalls).toBe(1);
    const payload = await getActiveNewWordsPractice();
    if (!payload || payload.preparing || payload.failed) throw new Error("esperava sessão ativa pronta");
    expect(payload.words.map((word) => word.lemma)).toEqual(["bread", "milk", "honey"]);
    expect(payload.sentences).toHaveLength(9);
  });

  it("abre a sessão com o que já tem quando a reposição falha", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
      createChatCompletion
        // 1ª leva: propõe 3 palavras, mas só bread recebe frases válidas.
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [
          { lemma: "bread", translation: "pão", part_of_speech: "noun" },
          { lemma: "rice", translation: "arroz", part_of_speech: "noun" },
          { lemma: "water", translation: "água", part_of_speech: "noun" }
        ] }) })
        .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
          { text: "I eat bread", translation: "eu como pão", word: "bread" },
          { text: "bread is good", translation: "pão é bom", word: "bread" },
          { text: "want bread", translation: "quero pão", word: "bread" }
        ] }) })
        .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [] }) })
        // Reposição: a IA falha (500 após os retries) — a sessão não pode cair.
        .mockRejectedValue(new Error("ia fora do ar"));
      const { sessionId } = await startNewWordsPractice({ count: 3 });
      await generateNewWordsDeck(sessionId);
      expect(client.records.get(sessionId)?.fields.status).toBe("active");
      const payload = await getActiveNewWordsPractice();
      if (!payload || payload.preparing || payload.failed) throw new Error("esperava sessão ativa pronta");
      expect(payload.words.map((word) => word.lemma)).toEqual(["bread"]);
      expect(payload.sentences).toHaveLength(3);
      expect(warnSpy).toHaveBeenCalledWith("new words: top-up failed", "learning_state_502");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("não ativa a sessão quando o lote de cards retorna posições incompletas", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
      createChatCompletion
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "bread", translation: "pão", part_of_speech: "noun" }] }) })
        .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
          { text: "I eat bread", translation: "eu como pão", word: "bread" },
          { text: "bread is good", translation: "pão é bom", word: "bread" },
          { text: "want bread", translation: "quero pão", word: "bread" }
        ] }) })
        .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [] }) })
        .mockRejectedValue(new Error("sem propostas adicionais"));
      client.incompleteBatchOnce = true;
      const { sessionId } = await startNewWordsPractice({ count: 3 });
      await generateNewWordsDeck(sessionId);
      expect(client.batchCalls).toBe(1);
      expect(client.records.get(sessionId)?.fields.status).toBe("failed");
      expect(client.records.get(sessionId)?.fields.unique_card_count).toBe(0);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("marca a sessão como failed (sem propagar erro) quando a geração falha", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
      createChatCompletion
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "bread", translation: "pão", part_of_speech: "noun" }] }) })
        .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
          { text: "I eat bread", translation: "eu como pão", word: "bread" },
          { text: "bread is good", translation: "pão é bom", word: "bread" },
          { text: "want bread", translation: "quero pão", word: "bread" }
        ] }) })
        // Reposição não acha palavra nova (só reproõe bread) e desiste sem erro.
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "bread", translation: "pão", part_of_speech: "noun" }] }) });
      const { sessionId } = await startNewWordsPractice({ count: 3 });
      const originalCreateRecord = client.createRecord.bind(client);
      client.createRecord = async (table: string, fields: Record<string, unknown>) => {
        if (table === "flashcards") throw new Error("falha ao gravar card");
        return originalCreateRecord(table, fields);
      };
      try {
        // A geração roda em background: o erro é sinalizado no status "failed",
        // não propagado.
        await expect(generateNewWordsDeck(sessionId)).resolves.toBeUndefined();
        expect(client.records.get(sessionId)?.fields.status).toBe("failed");
        expect(errorSpy).toHaveBeenCalled();
      } finally {
        client.createRecord = originalCreateRecord;
      }
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("falha da IA marca failed com failedReason no focus e o GET devolve o motivo", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
      // IA fora do ar: toda chamada rejeita (retries incluídos).
      createChatCompletion.mockRejectedValue(new Error("ia fora do ar"));
      const { sessionId } = await startNewWordsPractice({ count: 3 });
      await generateNewWordsDeck(sessionId);
      const session = client.records.get(sessionId);
      expect(session?.fields.status).toBe("failed");
      const focus = JSON.parse(String(session?.fields.focus)) as { failed?: boolean; failedReason?: string };
      expect(focus.failed).toBe(true);
      expect(focus.failedReason).toBe("Não foi possível escolher palavras novas agora. Tente novamente em instantes.");
      // Telemetria guarda somente o tipo; não registra texto da IA.
      expect(errorSpy).toHaveBeenCalledWith("new words: AI call failed (tentativa 1)", "Error");
      expect(errorSpy).toHaveBeenCalledWith("new words: deck generation failed", "learning_state_502");
      const payload = await getActiveNewWordsPractice();
      expect(payload).toMatchObject({ preparing: false, failed: true, sessionId, failedReason: "Não foi possível escolher palavras novas agora. Tente novamente em instantes." });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("não reativa sessão abandonada entre a última leitura e a gravação do estado", async () => {
    const { startNewWordsPractice, generateNewWordsDeck } = await import("../../lib/learning/new-words");
    createChatCompletion
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "bread", translation: "pão", part_of_speech: "noun" }] }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "I eat bread", translation: "eu como pão", word: "bread" },
        { text: "bread is good", translation: "pão é bom", word: "bread" },
        { text: "want bread", translation: "quero pão", word: "bread" }
      ] }) })
      // Reposição não acha palavra nova e desiste sem erro.
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [{ lemma: "bread", translation: "pão", part_of_speech: "noun" }] }) });
    const { sessionId } = await startNewWordsPractice({ count: 3 });
    const originalUpdate = client.updatePracticeSessionIfStatus.bind(client);
    client.updatePracticeSessionIfStatus = async (id: string, userId: string, profileId: string, expectedStatus: string, fields: Record<string, unknown>) => {
      // O abandono ocorre depois da releitura e antes do UPDATE condicional.
      if (id === sessionId && fields.status === "active") client.records.get(sessionId)!.fields.status = "abandoned";
      return originalUpdate(id, userId, profileId, expectedStatus, fields);
    };
    try {
      await generateNewWordsDeck(sessionId);
      expect(client.records.get(sessionId)?.fields.status).toBe("abandoned");
    } finally {
      client.updatePracticeSessionIfStatus = originalUpdate;
    }
  });

  it("getActiveNewWordsPractice sinaliza preparing e failed recente", async () => {
    const { getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    const now = new Date().toISOString();
    const session = await client.createRecord("practiceSessions", {
      type: "new_words", status: "preparing", focus: JSON.stringify({ count: 5 }),
      started_at: now, created_at: now, requested_word_count: 5
    });
    expect(await getActiveNewWordsPractice()).toMatchObject({ preparing: true, sessionId: session.id, requestedWordCount: 5,
      generationStage: "generating" });
    await client.updateRecord("practiceSessions", session.id, { status: "failed" });
    expect(await getActiveNewWordsPractice()).toMatchObject({ preparing: false, failed: true, sessionId: session.id });
    // Falha antiga (mais de 10 minutos) é lixo inerte: não aparece para a UI.
    await client.updateRecord("practiceSessions", session.id, { created_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    expect(await getActiveNewWordsPractice()).toBeNull();
  });

  it("retry de propostas traz feedback das recusadas e devolve palavras novas", async () => {
    createChatCompletion.mockClear();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { generateNewWordProposals } = await import("../../lib/learning/new-words");
      createChatCompletion
        // Tentativa 1: 3 candidatas, todas já conhecidas do aluno (validação zera).
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [
          { lemma: "apple", translation: "maçã", part_of_speech: "noun" },
          { lemma: "go", translation: "ir", part_of_speech: "verb" },
          { lemma: "went", translation: "foi", part_of_speech: "verb" }
        ] }) })
        // Tentativa 2: 3 candidatas inéditas.
        .mockResolvedValueOnce({ content: JSON.stringify({ words: [
          { lemma: "bread", translation: "pão", part_of_speech: "noun" },
          { lemma: "milk", translation: "leite", part_of_speech: "noun" },
          { lemma: "honey", translation: "mel", part_of_speech: "noun" }
        ] }) });
      const bank = [
        { lemma: "apple", displayText: "apple", formsJson: '["apples"]' },
        { lemma: "go", displayText: "go", formsJson: '["went","gone"]' }
      ];
      const result = await generateNewWordProposals([{ lemma: "banana", translation: "banana" }], bank, 3, "Inglês", "B1");
      expect(createChatCompletion).toHaveBeenCalledTimes(2);
      expect(result.map((word) => word.lemma)).toEqual(["bread", "milk", "honey"]);
      const attempt1 = createChatCompletion.mock.calls[0][0] as Array<{ role: string; content: string }>;
      const attempt2 = createChatCompletion.mock.calls[1][0] as Array<{ role: string; content: string }>;
      // Tentativa 1 pede o dobro (count 3 → 6 candidatas) e não fala de recusadas.
      expect(attempt1[1].content).toContain("6 candidatas");
      expect(attempt1[1].content).not.toContain("recusadas");
      expect(attempt1[0].content).not.toContain("NÃO repita");
      // Tentativa 2 carrega o bloco de recusadas com os lemmas da tentativa 1.
      expect(attempt2[1].content).toContain("IMPORTANTE: estas palavras foram recusadas por já existirem no vocabulário do aluno ou serem inválidas — escolha OUTRAS completamente diferentes:");
      expect(attempt2[1].content).toContain('["apple","go","went"]');
      expect(attempt2[0].content).toContain("NÃO repita nenhuma palavra da lista de recusadas.");
      // Observabilidade: aceitas/alvo por tentativa e quantas foram pedidas.
      expect(logSpy).toHaveBeenCalledWith("new words: propostas aceitas 0/3 (pedidas 6)");
      expect(logSpy).toHaveBeenCalledWith("new words: propostas aceitas 3/3 (pedidas 6)");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("pede o dobro de candidatas e usa só o pedido na leva principal", async () => {
    createChatCompletion.mockClear();
    const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    createChatCompletion
      // 6 candidatas válidas para um pedido de 3.
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [
        { lemma: "bread", translation: "pão", part_of_speech: "noun" },
        { lemma: "milk", translation: "leite", part_of_speech: "noun" },
        { lemma: "honey", translation: "mel", part_of_speech: "noun" },
        { lemma: "rice", translation: "arroz", part_of_speech: "noun" },
        { lemma: "water", translation: "água", part_of_speech: "noun" },
        { lemma: "cheese", translation: "queijo", part_of_speech: "noun" }
      ] }) })
      // Frases só para as 3 primeiras (6 por palavra) — o excedente é fatiado fora.
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "I eat bread", translation: "eu como pão", word: "bread" },
        { text: "bread is good", translation: "pão é bom", word: "bread" },
        { text: "want bread", translation: "quero pão", word: "bread" },
        { text: "I have bread", translation: "eu tenho pão", word: "bread" },
        { text: "bread on the table", translation: "pão na mesa", word: "bread" },
        { text: "bread with butter", translation: "pão com manteiga", word: "bread" },
        { text: "milk is good", translation: "leite é bom", word: "milk" },
        { text: "I want milk", translation: "eu quero leite", word: "milk" },
        { text: "milk and bread", translation: "leite e pão", word: "milk" },
        { text: "I have milk", translation: "eu tenho leite", word: "milk" },
        { text: "milk in the cup", translation: "leite na xícara", word: "milk" },
        { text: "she drinks milk", translation: "ela bebe leite", word: "milk" },
        { text: "honey is sweet", translation: "mel é doce", word: "honey" },
        { text: "I want honey", translation: "eu quero mel", word: "honey" },
        { text: "honey and milk", translation: "mel e leite", word: "honey" },
        { text: "I have honey", translation: "eu tenho mel", word: "honey" },
        { text: "honey on the bread", translation: "mel no pão", word: "honey" },
        { text: "they sell honey", translation: "eles vendem mel", word: "honey" }
      ] }) });
    const { sessionId } = await startNewWordsPractice({ count: 3 });
    await generateNewWordsDeck(sessionId);
    // Sem top-up: 1 chamada de propostas + 1 de frases (6 por palavra fecha em 1 rodada).
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    const firstCall = createChatCompletion.mock.calls[0][0] as Array<{ role: string; content: string }>;
    expect(firstCall[1].content).toContain("6 candidatas");
    const session = client.records.get(sessionId);
    expect(session?.fields.status).toBe("active");
    expect(session?.fields.selected_word_count).toBe(3);
    expect(session?.fields.unique_card_count).toBe(18);
    const payload = await getActiveNewWordsPractice();
    if (!payload || payload.preparing || payload.failed) throw new Error("esperava sessão ativa pronta");
    expect(payload.words.map((word) => word.lemma)).toEqual(["bread", "milk", "honey"]);
    expect(payload.sentences).toHaveLength(18);
  });

  it("gera uma sessão completa de uma palavra com seis frases", async () => {
    createChatCompletion.mockReset();
    const { startNewWordsPractice, generateNewWordsDeck, getActiveNewWordsPractice } = await import("../../lib/learning/new-words");
    createChatCompletion
      .mockResolvedValueOnce({ content: JSON.stringify({ words: [
        { lemma: "bread", translation: "pão", part_of_speech: "noun" },
        { lemma: "milk", translation: "leite", part_of_speech: "noun" }
      ] }) })
      .mockResolvedValueOnce({ content: sentenceResponse({ sentences: [
        { text: "I eat bread", translation: "eu como pão", word: "bread" },
        { text: "bread is good", translation: "pão é bom", word: "bread" },
        { text: "want bread", translation: "quero pão", word: "bread" },
        { text: "I have bread", translation: "eu tenho pão", word: "bread" },
        { text: "bread on the table", translation: "pão na mesa", word: "bread" },
        { text: "bread with butter", translation: "pão com manteiga", word: "bread" }
      ] }) });
    const { sessionId } = await startNewWordsPractice({ count: 1 });
    await generateNewWordsDeck(sessionId);
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    const session = client.records.get(sessionId);
    expect(session?.fields.status).toBe("active");
    expect(session?.fields.selected_word_count).toBe(1);
    expect(session?.fields.unique_card_count).toBe(6);
    const payload = await getActiveNewWordsPractice();
    if (!payload || payload.preparing || payload.failed) throw new Error("esperava sessão ativa pronta");
    expect(payload.words.map((word) => word.lemma)).toEqual(["bread"]);
    expect(payload.sentences).toHaveLength(6);
  });
});

describe("julgamento de tentativas (judgeNewWordsAttempt)", () => {
  beforeEach(() => {
    client.reset();
    // Os testes de geração acima acumulam chamadas na IA: zera para as asserções de chamada abaixo.
    vi.clearAllMocks();
  });

  function seedActiveSession() {
    return (async () => {
      const now = new Date().toISOString();
      const session = await client.createRecord("practiceSessions", {
        type: "new_words", status: "active", focus: JSON.stringify({ count: 1 }), started_at: now, created_at: now
      });
      const word = await client.createRecord("words", { user_id: "user-1", lemma: "bread", display_text: "bread", translation: "pão" });
      const sense = await client.createRecord("wordSenses", {
        user_id: "user-1", language_profile_id: "profile-1", word_id: word.id, translation: "pão",
        review_state: "new", familiarity_score: 0, review_interval_days: 1, review_ease: 2.3,
        review_streak: 0, lapse_count: 0, learning_step: 0,
      });
      const card = await client.createRecord("flashcards", {
        user_id: "user-1", practice_session_id: session.id, card_type: "translation",
        target_word_id: word.id, target_sense_id: sense.id,
        prompt: "I eat bread", sentence: "I eat bread", audio_text: "I eat bread",
        expected_answer: "eu como pão", translation: "eu como pão", initial_position: 0
      });
      return { sessionId: session.id, sentenceId: card.id };
    })();
  }

  it("tradução idêntica à referência pula a IA e persiste match exact / was_correct", async () => {
    const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
    const { sessionId, sentenceId } = await seedActiveSession();
    // Se a IA fosse chamada, diria "incorrect": o teste prova que ela nem roda.
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({ verdict: "incorrect", feedback: "não é isso", corrected_translation: "outra coisa" }) });

    const result = await judgeNewWordsAttempt({
      sessionId, clientAttemptId: "attempt-exact-001", sentenceId, userTranslation: "Eu como pão."
    });

    expect(createChatCompletion).not.toHaveBeenCalled();
    expect(result.sentenceId).toBe(sentenceId);
    expect(result.judgment).toEqual({ verdict: "correct", feedback: "Isso mesmo!", correctedTranslation: "eu como pão" });
    expect(result.senseCreated).toBe(false);
    const attempt = [...client.records.values()].find((record) => record.fields.client_attempt_id === "attempt-exact-001");
    expect(attempt?.fields.match_result).toBe("exact");
    expect(attempt?.fields.was_correct).toBe(true);
  });

  it("tradução não-exata continua no fluxo com IA (com fallback se a IA falhar)", async () => {
    const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
    const { sessionId, sentenceId } = await seedActiveSession();
    createChatCompletion.mockRejectedValue(new Error("ia fora do ar"));

    const result = await judgeNewWordsAttempt({
      sessionId, clientAttemptId: "attempt-loose-001", sentenceId, userTranslation: "como pão eu"
    });

    expect(createChatCompletion).toHaveBeenCalledTimes(1);
    expect(result.judgment.verdict).toBe("incorrect");
    const attempt = [...client.records.values()].find((record) => record.fields.client_attempt_id === "attempt-loose-001");
    expect(attempt?.fields.match_result).toBe("incorrect");
    expect(attempt?.fields.was_correct).toBe(false);
  });

  it("rereads the unique-attempt winner so concurrent retries return the same response", async () => {
    const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
    const { sessionId, sentenceId } = await seedActiveSession();
    client.enforceUniqueAttempts = true;

    const input = {
      sessionId, clientAttemptId: "attempt-concurrent-001", sentenceId, userTranslation: "Eu como pão.",
      responseTimeMs: 1200, audioReplayCount: 1, usedSpeech: true, audioFailed: false,
    };
    const [winner, retry] = await Promise.all([judgeNewWordsAttempt(input), judgeNewWordsAttempt(input)]);

    expect(retry).toEqual(winner);
    expect([...client.records.values()].filter((record) => record.fields.client_attempt_id === input.clientAttemptId)).toHaveLength(1);
  });

  it("returns a committed Task 8 attempt on response retry without repeating SRS or its event", async () => {
    const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
    const { sessionId, sentenceId } = await seedActiveSession();
    client.enforceUniqueAttempts = true;
    const input = {
      sessionId, clientAttemptId: "attempt-response-lost-001", sentenceId, userTranslation: "Eu como pão.",
      responseTimeMs: 1200,
    };

    client.loseAttemptResponseOnce = true;
    await expect(judgeNewWordsAttempt(input)).rejects.toMatchObject({ status: 502 });
    const retry = await judgeNewWordsAttempt(input);

    expect(retry).toMatchObject({ sentenceId, clientAttemptId: input.clientAttemptId, rating: "easy" });
    expect(client.reviewMarks).toBe(1);
    expect(client.events.filter((name) => name === "new_words_attempt_judged")).toHaveLength(1);
    expect([...client.records.values()].filter((record) => record.fields.client_attempt_id === input.clientAttemptId)).toHaveLength(1);
  });

  it("returns the persisted winner when concurrent AI judgments diverge", async () => {
    const { judgeNewWordsAttempt } = await import("../../lib/learning/new-words");
    const { sessionId, sentenceId } = await seedActiveSession();
    client.enforceUniqueAttempts = true;
    createChatCompletion
      .mockResolvedValueOnce({ content: JSON.stringify({ verdict: "incorrect", feedback: "feedback vencedor", corrected_translation: "eu como pão" }) })
      .mockResolvedValueOnce({ content: JSON.stringify({ verdict: "acceptable", feedback: "feedback perdedor", corrected_translation: "eu como o pão" }) });
    const input = {
      sessionId, clientAttemptId: "attempt-divergent-ai-001", sentenceId, userTranslation: "resposta ambígua",
      responseTimeMs: 1800,
    };

    const [first, second] = await Promise.all([judgeNewWordsAttempt(input), judgeNewWordsAttempt(input)]);
    const persisted = [...client.records.values()].find((record) => record.fields.client_attempt_id === input.clientAttemptId)!;
    const persistedJudgment = JSON.parse(String(persisted.fields.judgment_json));
    delete persistedJudgment._senseCreated;

    expect(second).toEqual(first);
    expect(first.judgment).toEqual(persistedJudgment);
    expect(first.rating).toBe(persisted.fields.final_rating);
    expect(client.reviewMarks).toBe(1);
    expect(client.events.filter((name) => name === "new_words_attempt_judged")).toHaveLength(1);
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
