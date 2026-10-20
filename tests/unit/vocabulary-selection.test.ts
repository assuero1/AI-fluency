import { contextualVocabularyAiFixture } from "../helpers/contextual-vocabulary-ai";
import { applyVocabularyAdoptionsDouble, durableVocabularyUsageDouble } from "../helpers/durable-vocabulary-usage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestMessage = {
  id: string;
  fields: {
    user_id: string;
    conversation_id: string;
    role: "user" | "assistant";
    text: string;
    audio_url: string;
    transcript_text: string;
    language_detected: string;
    tokens_used: number;
    created_at: string;
  };
};

function buildMessage(id: string, role: "user" | "assistant", text: string, conversationId = "conversation-1"): TestMessage {
  return {
    id,
    fields: {
      user_id: "user-1",
      conversation_id: conversationId,
      role,
      text,
      audio_url: "",
      transcript_text: "",
      language_detected: "en",
      tokens_used: 0,
      created_at: "2026-07-10T10:00:00.000Z"
    }
  };
}

function buildCandidate(id: string, source: "user" | "assistant", occurrenceCount: number) {
  const normalized = id.split(":")[1];
  return {
    id,
    text: normalized,
    normalized,
    source,
    messageId: "message-1",
    context: "context",
    occurrenceCount,
    correctOccurrenceCount: occurrenceCount,
    incorrectOccurrenceCount: 0,
    eligible: true
  };
}

let messages: TestMessage[] = [];
let corrections: Array<{ id: string; fields: Record<string, unknown> }> = [];
let profile = { id: "profile-1", fields: { language_code: "en" } };
const words: Array<{ id: string; fields: Record<string, unknown> }> = [];
const senses: Array<{ id: string; fields: Record<string, unknown> }> = [];
const practiceSessions: Array<{ id: string; fields: Record<string, unknown> }> = [];
const usageSummaries: Array<{ id: string; fields: Record<string, unknown> }> = [];
const users: Array<{ id: string; fields: Record<string, unknown> }> = [
  { id: "user-1", fields: { timezone: "UTC" } }
];
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn();
const getRecord = vi.fn();
const createRecord = vi.fn();
const updateRecord = vi.fn();
const listRecords = vi.fn();
const createChatCompletion = vi.fn();
const addSavedWordsToDailyFeedback = vi.fn();

vi.mock("../../lib/ai/client", () => ({
  createChatCompletion: async (...args: Parameters<typeof createChatCompletion>) => contextualVocabularyAiFixture(await createChatCompletion(...args), args[0])
}));
vi.mock("../../lib/learning/conversations", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/learning/conversations")>();
  return {
    ...original,
    getConversation: vi.fn(async (conversationId: string) => ({
      conversation: {
        id: conversationId,
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          status: "completed",
          started_at: "2026-07-10T09:00:00.000Z",
          ended_at: "2026-07-10T10:00:00.000Z"
        }
      },
      profile,
      messages,
      corrections
    }))
  };
});
vi.mock("../../lib/learning/feedback", () => ({ addSavedWordsToDailyFeedback }));
vi.mock("../../lib/supabase/client", () => ({
  TeableRequestError: class TeableRequestError extends Error {},
  getTeableClient: () => ({
    listRecords,
    listAllRecords: listRecords,
    listRecordsWhere,
    listRecordsWhereAll,
    getRecord,
    createRecord,
    applyVocabularyAdoptionsToFeedback: (conversationId: string) => applyVocabularyAdoptionsDouble({ words, summaries: usageSummaries }, conversationId, count => addSavedWordsToDailyFeedback(undefined, count)),
    recordKnownVocabularyUsageBatch: async (_conversationId: string, items: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>[0][]) => {
      const record = durableVocabularyUsageDouble({ words, senses, summaries: usageSummaries }, createRecord, updateRecord);
      const rows = [];
      for (const item of items) rows.push(await record(item));
      return rows;
    },
    recordVocabularyUsageDurably: (...args: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>) => durableVocabularyUsageDouble({ words, senses, summaries: usageSummaries }, createRecord, updateRecord)(...args),
    updateRecord
  })
}));

describe("vocabulary candidate selection", () => {
  beforeEach(() => {
    messages = [];
    corrections = [];
    profile = { id: "profile-1", fields: { language_code: "en" } };
    words.splice(0);
    senses.splice(0);
    usageSummaries.splice(0);
    practiceSessions.splice(0);
    vi.clearAllMocks();
    addSavedWordsToDailyFeedback.mockResolvedValue(undefined);
    createChatCompletion.mockResolvedValue({ content: "[]", tokensUsed: 1 });
    listRecords.mockImplementation(async (table: string) => table === "words"
      ? [...words]
      : table === "wordSenses"
        ? [...senses]
        : table === "wordUsageSummaries"
          ? [...usageSummaries]
          : []);
    const tableRecords = (table: string) =>
      table === "words" ? words : table === "wordSenses" ? senses : table === "wordUsageSummaries" ? usageSummaries : table === "practiceSessions" ? practiceSessions : users;
    listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) =>
      tableRecords(table).filter((record) => String(record.fields[field] ?? "") === value)
    );
    listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) =>
      tableRecords(table).filter((record) => filters.every(({ field, value }) => String(record.fields[field] ?? "") === value))
    );
    getRecord.mockImplementation(async (table: string, id: string) => {
      const record = tableRecords(table).find((item) => item.id === id);
      if (!record) throw new Error("not found");
      return record;
    });
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      const target = table === "words" ? words : table === "wordSenses" ? senses : usageSummaries;
      const record = { id: `${table}-${target.length + 1}`, fields: { ...fields } };
      target.push(record);
      return record;
    });
    updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      const source = table === "words" ? words : table === "wordSenses" ? senses : usageSummaries;
      const record = source.find((item) => item.id === id)!;
      record.fields = { ...record.fields, ...fields };
      return record;
    });
  });

  it("preserves dictionary accents and distinguishes accented words", async () => {
    const { normalizeVocabularySpelling, groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    expect(normalizeVocabularySpelling(" Quizá ")).toBe("quizá");
    expect(normalizeVocabularySpelling("sí")).not.toBe(normalizeVocabularySpelling("si"));
    createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:quizá", lemma: "quizá", translation: "talvez" }]) });
    const groups = await groupNewVocabularyCandidates([buildCandidate("user:quizá", "user", 1)], [], "es");
    expect(groups[0].displayText).toBe("quizá");
  });

  it("groups identical reviewed glosses despite missing or inconsistent grammatical labels", async () => {
    const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    const analyses = [
      { id: "user:a:1", lemma: "a", translation: "um", part_of_speech: "" },
      { id: "user:a:2", lemma: "a", translation: "um", part_of_speech: "determiner" },
      { id: "user:a:3", lemma: "a", translation: "um", part_of_speech: "article" },
      { id: "user:i:1", lemma: "i", translation: "eu", part_of_speech: "pronoun" },
      { id: "user:i:2", lemma: "i", translation: "eu", part_of_speech: "" }
    ];
    createChatCompletion.mockResolvedValue({ content: JSON.stringify(analyses), tokensUsed: 1 });
    const groups = await groupNewVocabularyCandidates(analyses.map(item => buildCandidate(item.id, "user", item.id === "user:i:1" ? 3 : item.id === "user:i:2" ? 2 : 1)), [], "en");
    expect(groups).toHaveLength(2);
    expect(groups.find(group => group.lemma === "a")).toMatchObject({ translation: "um", occurrenceCount: 3, candidateIds: ["user:a:1", "user:a:2", "user:a:3"] });
    expect(groups.find(group => group.lemma === "i")).toMatchObject({ translation: "eu", occurrenceCount: 5, correctOccurrenceCount: 5, candidateIds: ["user:i:1", "user:i:2"] });
  });

  it("keeps incompatible explicit classes and an ambiguous unlabeled occurrence separate", async () => {
    const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    const analyses = [
      { id: "user:orange:1", lemma: "orange", translation: "laranja", part_of_speech: "noun" },
      { id: "user:orange:2", lemma: "orange", translation: "laranja", part_of_speech: "adjective" },
      { id: "user:orange:3", lemma: "orange", translation: "laranja", part_of_speech: "" }
    ];
    createChatCompletion.mockResolvedValue({ content: JSON.stringify(analyses), tokensUsed: 1 });
    const groups = await groupNewVocabularyCandidates(analyses.map(item => buildCandidate(item.id, "user", 1)), [], "en");
    expect(groups).toHaveLength(3);
    expect(groups.map(group => group.candidateIds)).toEqual([["user:orange:1"], ["user:orange:2"], ["user:orange:3"]]);
  });

  it("keeps distinct glosses and accents separate even when grammatical labels match", async () => {
    const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    const analyses = [
      { id: "user:book:1", lemma: "book", translation: "livro", part_of_speech: "" },
      { id: "user:book:2", lemma: "book", translation: "reservar", part_of_speech: "" },
      { id: "user:si:1", lemma: "si", translation: "se", part_of_speech: "" },
      { id: "user:sí:1", lemma: "sí", translation: "sim", part_of_speech: "" },
      { id: "user:grandparent:1", lemma: "grandparent", translation: "avó", part_of_speech: "noun" },
      { id: "user:grandparent:2", lemma: "grandparent", translation: "avô", part_of_speech: "noun" }
    ];
    createChatCompletion.mockResolvedValue({ content: JSON.stringify(analyses), tokensUsed: 1 });
    const groups = await groupNewVocabularyCandidates(analyses.map(item => buildCandidate(item.id, "user", 1)), [], "en");
    expect(groups).toHaveLength(6);
    expect(groups.filter(group => group.lemma === "book").map(group => group.translation)).toEqual(["livro", "reservar"]);
    expect(groups.map(group => group.lemma)).toContain("sí");
    expect(groups.filter(group => group.lemma === "grandparent").map(group => group.translation)).toEqual(["avó", "avô"]);
  });

  it("offers common and single-letter words regardless of a fixed stoplist", async () => {
    const { extractUserVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    const candidates = extractUserVocabularyCandidates([buildMessage("m-common", "user", "yo ser siempre nunca aunque hoy ayer y")], [], "es", "pt-BR");
    expect(candidates.map(item => item.text)).toEqual(["yo", "ser", "siempre", "nunca", "aunque", "hoy", "ayer", "y"]);
  });

  it("saves a corrected-only word with zero correct uses, including on retry", async () => {
    profile = { id: "profile-1", fields: { language_code: "es" } };
    messages = [buildMessage("m-quiza", "user", "quiza")];
    corrections = [{ id: "c-quiza", fields: { message_id: "m-quiza", original_text: "quiza", corrected_text: "quizá" } }];
    createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:quizá", lemma: "quizá", translation: "talvez" }]) });
    const { getConversationVocabularyGroups, saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    const groups = await getConversationVocabularyGroups("corrected-only-regression");
    expect(groups[0]).toMatchObject({ displayText: "quizá", eligible: true, correctOccurrenceCount: 0, incorrectOccurrenceCount: 1 });
    const result = await saveSelectedVocabulary("corrected-only-regression", groups[0].candidateIds);
    expect(result.newWordCount).toBe(1);
    expect(words[0].fields).toMatchObject({ display_text: "quizá", total_uses: 0 });
    expect(JSON.parse(String(words[0].fields.forms_json))).toEqual(["quizá"]);
    expect(senses[0].fields.total_uses).toBe(0);
    expect(usageSummaries[0].fields).toMatchObject({ observed_count: 1, correct_use_count: 0, correction_count: 1 });
    await saveSelectedVocabulary("corrected-only-regression", groups[0].candidateIds);
    expect(words).toHaveLength(1);
    expect(words[0].fields.total_uses).toBe(0);
  });

  describe("stopword filtering", () => {
    it("flags target-language and Portuguese stopwords but keeps content words", async () => {
      const { isVocabularyStopword } = await import("../../lib/learning/vocabulary-selection");

      expect(isVocabularyStopword("que", "es")).toBe(true);
      expect(isVocabularyStopword("es", "es")).toBe(true);
      expect(isVocabularyStopword("una", "es")).toBe(true);
      expect(isVocabularyStopword("pero", "es")).toBe(true);
      expect(isVocabularyStopword("hoy", "es")).toBe(true);
      expect(isVocabularyStopword("biblioteca", "es")).toBe(false);
      expect(isVocabularyStopword("the", "en")).toBe(true);
      expect(isVocabularyStopword("house", "en")).toBe(false);
      // Portuguese (native language) is filtered in every target language.
      expect(isVocabularyStopword("mas", "en")).toBe(true);
      expect(isVocabularyStopword("até", "es")).toBe(true);
    });

    it("keeps Spanish function words and all learner tokens in candidates", async () => {
      const { extractVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      messages = [buildMessage("m-es", "user", "que es una pero hoy biblioteca roja")];

      const spanish = extractVocabularyCandidates(messages, [], "es").map((candidate) => candidate.normalized);

      expect(spanish).toEqual(["que", "es", "una", "pero", "hoy", "biblioteca", "roja"]);

      messages = [buildMessage("m-en", "user", "I went ao mercado yesterday")];
      const english = extractVocabularyCandidates(messages, [], "en").map((candidate) => candidate.normalized);

      expect(english).toContain("went");
      expect(english).toContain("mercado");
      expect(english).toContain("ao");
    });

    it("keeps every token when the language is unknown", async () => {
      const { extractVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      messages = [buildMessage("m-auto", "user", "the house ao lado")];

      const ids = extractVocabularyCandidates(messages).map((candidate) => candidate.normalized);

      expect(ids).toContain("the");
      expect(ids).toContain("house");
      expect(ids).toContain("ao");
    });
  });

  describe("diacritic-insensitive normalization", () => {
    it("normalizes case and strips diacritics", async () => {
      const { normalizeVocabularyToken } = await import("../../lib/learning/vocabulary-selection");

      expect(normalizeVocabularyToken(" Café ")).toBe("cafe");
      expect(normalizeVocabularyToken("SÃO")).toBe("sao");
      expect(normalizeVocabularyToken("niño")).toBe("nino");
    });

    it("matches irregular lemmas regardless of diacritics", async () => {
      const { fallbackVocabularyLemma } = await import("../../lib/learning/vocabulary-selection");

      expect(fallbackVocabularyLemma("são", "pt")).toBe("ser");
      expect(fallbackVocabularyLemma("sao", "pt-BR")).toBe("sao");
      expect(fallbackVocabularyLemma("était", "fr")).toBe("être");
    });

    it("matches existing words whose canonical_key keeps the legacy accented form", async () => {
      profile = { id: "profile-1", fields: { language_code: "en" } };
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "café",
          display_text: "café",
          canonical_key: JSON.stringify(["user-1", "profile-1", "café"]),
          forms_json: "[]",
          total_uses: 1
        }
      });
      messages = [buildMessage("m-cafe", "user", "Café culture")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-legacy-key", ["user:café"]);

      expect(result.newWordCount).toBe(0);
      expect(result.updatedWordCount).toBe(1);
      expect(words).toHaveLength(1);
      expect(createRecord.mock.calls.filter(([table]) => table === "words")).toHaveLength(0);
    });
  });

  describe("batched linguistic analysis", () => {
    it("splits large candidate sets into chunks of at most five", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = Array.from({ length: 45 }, (_, index) => buildCandidate(`user:w${index}`, "user", 1));
      // Ids outside each chunk are ignored by the analysis parser, so one
      // response covering every candidate keeps all chunks translated and the
      // translation fallback out of this call count.
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify(candidates.map((candidate) => ({ id: candidate.id, lemma: candidate.normalized, translation: "x" }))),
        tokensUsed: 1
      });

      await groupNewVocabularyCandidates(candidates, [], "en");

      expect(createChatCompletion).toHaveBeenCalledTimes(9);
      expect(createChatCompletion.mock.calls.every(([messages]) => JSON.parse(messages[1].content.split("Itens: ")[1]).length <= 5)).toBe(true);
      // O modelo configurado é híbrido (thinking): sem disableThinking o
      // raciocínio consome o orçamento de tokens e o JSON vem truncado depois
      // do timeout, derrubando todo o chunk (palavras sem tradução não salvam).
      expect(createChatCompletion.mock.calls[0][1]).toMatchObject({
        maxTokens: 2_000,
        timeoutMs: 15_000,
        disableThinking: true
      });
    });

    it("recovers an untranslated cached occurrence without reanalyzing approved neighbors", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = [buildCandidate("user:bought", "user", 1), buildCandidate("user:book", "user", 1)];
      createChatCompletion.mockImplementation(async (messages, options) => {
        const items = JSON.parse(messages[1].content.split("Itens: ")[1]);
        if (options.operation === "vocabulary.repair") return { content: "[]" };
        return { content: JSON.stringify(items.filter((item: { id: string }) => item.id.endsWith(":book")).map((item: { id: string }) => ({ ...item, lemma: "book", translation: "livro" }))) };
      });
      const first = await groupNewVocabularyCandidates(candidates, [], "en", "cold-retry");
      expect(first.find(group => group.lemma === "bought")?.translation).toBe("");
      createChatCompletion.mockClear();
      createChatCompletion.mockImplementation(async (messages, options) => {
        const items = JSON.parse(messages[1].content.split("Itens: ")[1]);
        if (options.operation === "vocabulary.repair") return { content: JSON.stringify(items.map((item: { id: string }) => ({ id: item.id, translation: "comprar" }))) };
        expect(items.map((item: { id: string }) => item.id)).toEqual(["user:bought"]);
        return { content: JSON.stringify([{ id: "user:bought", lemma: "buy", translation: "comprar" }]) };
      });
      const retry = await groupNewVocabularyCandidates(candidates, [], "en", "cold-retry");
      expect(retry.find(group => group.lemma === "buy")?.translation).toBe("comprar");
      expect(retry.find(group => group.lemma === "book")?.translation).toBe("livro");
      expect(createChatCompletion).toHaveBeenCalledTimes(1);
    });

    it("runs analysis chunks with limited concurrency and merges every chunk result", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = Array.from({ length: 45 }, (_, index) => buildCandidate(`user:w${index}`, "user", 1));
      let inFlight = 0;
      let maxInFlight = 0;
      createChatCompletion.mockImplementation(() => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise((resolve) => setTimeout(() => {
          inFlight -= 1;
          resolve({ content: "[]", tokensUsed: 1 });
        }, 5));
      });

      await groupNewVocabularyCandidates(candidates, [], "en");

      expect(maxInFlight).toBeGreaterThan(1);
      expect(maxInFlight).toBeLessThanOrEqual(3);
    });

    it("logs an error and falls back when a chunk fails instead of swallowing it", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      createChatCompletion
        .mockRejectedValueOnce(new Error("timeout"))
        .mockResolvedValueOnce({ content: "[]", tokensUsed: 1 });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = Array.from({ length: 25 }, (_, index) => buildCandidate(`user:working${index}`, "user", 1));

      const groups = await groupNewVocabularyCandidates(candidates, [], "en");

      expect(error).toHaveBeenCalled();
      expect(groups.length).toBeGreaterThan(0);
      expect(groups.every((group) => group.lemma.startsWith("working"))).toBe(true);
    });

    it("logs an error when the chunk response is not parseable JSON", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      createChatCompletion.mockResolvedValue({ content: "[{not json]", tokensUsed: 1 });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      await groupNewVocabularyCandidates([buildCandidate("user:working", "user", 1)], [], "en");

      expect(error).toHaveBeenCalled();
    });
  });

  describe("translation fallback", () => {
    it.each([
      ["bought", "buy", "comprar", "I bought a book"],
      ["found", "find", "encontrar", "I found a book"],
      ["found", "found", "fundar", "They found a company"]
    ])("preserves reviewed %s/%s dictionary gloss without a repair dependency", async (surface, lemma, translation, context) => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidate = { ...buildCandidate(`user:${surface}`, "user", 1), context };
      createChatCompletion.mockImplementation(async (_messages, options) => {
        if (options.operation === "vocabulary.repair") throw new Error("repair unavailable");
        return { content: JSON.stringify([{ id: candidate.id, lemma, translation, part_of_speech: "verb" }]) };
      });
      const groups = await groupNewVocabularyCandidates([candidate], [], "en", `reviewed-${lemma}`);
      expect(groups[0]).toMatchObject({ lemma, translation, partOfSpeech: "verb" });
      expect(createChatCompletion).toHaveBeenCalledTimes(1);
      const reviewer = await import("../../lib/learning/meaning-verification");
      expect(reviewer.verifyVocabularyMeanings).toHaveBeenCalledWith(expect.arrayContaining([
        expect.objectContaining({ lemma, translation, context })
      ]), "en", "pt-BR", expect.objectContaining({ telemetry: expect.any(Object) }));
    });

    it.each(["invalid", "uncertain", "missing", "unavailable"])("keeps inflected proposals fail closed for %s review and unavailable repair", async verdict => {
      const reviewer = await import("../../lib/learning/meaning-verification");
      if (verdict === "unavailable") vi.mocked(reviewer.verifyVocabularyMeanings).mockRejectedValueOnce(new Error("review unavailable"));
      else vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map(verdict === "missing" ? [] : [
        ["user:found", { verdict: verdict as "invalid" | "uncertain", reason: "context does not establish meaning" }]
      ]));
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidate = { ...buildCandidate("user:found", "user", 1), context: "They founded a company" };
      // Deliberately wrong lemma for this meaning; a lexical shortcut must not
      // borrow find/encontrar just because found is also an inflection of find.
      createChatCompletion.mockImplementation(async (_messages, options) => options.operation === "vocabulary.repair"
        ? { content: "[]" }
        : { content: JSON.stringify([{ id: candidate.id, lemma: "find", translation: "encontrar", part_of_speech: "verb" }]) });
      const groups = await groupNewVocabularyCandidates([candidate], [], "en", `closed-${verdict}`);
      expect(groups[0].translation).toBe("");
      expect(createChatCompletion).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["bought", "buy", "comprar", "I <target>bought</target> a book"],
      ["found", "find", "encontrar", "I <target>found</target> a book"],
      ["found", "found", "fundar", "They <target>found</target> a company"]
    ])("repairs absent fresh analysis for %s into contextual %s", async (surface, lemma, translation, context) => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidate = { ...buildCandidate(`user:${surface}`, "user", 1), context };
      createChatCompletion.mockImplementation(async (_messages, options) => options.operation === "vocabulary.selection"
        ? { content: "[truncated" }
        : { content: JSON.stringify([{ id: candidate.id, lemma, translation, part_of_speech: "verb" }]) });
      const groups = await groupNewVocabularyCandidates([candidate], [], "en", `canonical-${lemma}`);
      expect(groups[0]).toMatchObject({ lemma, translation, partOfSpeech: "verb" });
      const repairItems = JSON.parse(createChatCompletion.mock.calls[1][0][1].content.split("Itens: ")[1]);
      expect(repairItems[0]).toMatchObject({ text: surface, context, canonicalRepair: true });
    });

    it.each(["missing-lemma", "missing-pos", "translation-only", "invalid", "uncertain", "unavailable", "known-lemma"])("does not promote canonical repair with %s", async failure => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const reviewer = await import("../../lib/learning/meaning-verification");
      if (failure === "unavailable") vi.mocked(reviewer.verifyVocabularyMeanings).mockRejectedValueOnce(new Error("unavailable"));
      if (failure === "invalid" || failure === "uncertain") vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map([
        ["user:bought", { verdict: failure, reason: "not verified" }]
      ]));
      const candidate = { ...buildCandidate("user:bought", "user", 1), context: "I <target>bought</target> a book" };
      createChatCompletion.mockImplementation(async (_messages, options) => options.operation === "vocabulary.selection"
        ? { content: "[]" }
        : { content: JSON.stringify([{ id: candidate.id, translation: "comprei",
          ...(failure !== "missing-lemma" && failure !== "translation-only" ? { lemma: "buy" } : {}),
          ...(failure !== "missing-pos" && failure !== "translation-only" ? { part_of_speech: "verb" } : {}) }]) });
      const groups = await groupNewVocabularyCandidates([candidate], failure === "known-lemma" ? [{ lemma: "buy", displayText: "buy", formsJson: "[]" }] : [], "en", `canonical-closed-${failure}`);
      expect(groups.every(group => !group.translation)).toBe(true);
    });

    it("blocks a fresh canonical repair that changes into a known lemma without sense identity", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const { isVocabularyInflectionOf } = await import("../../packages/contracts/src/vocabulary");
      const candidate = { ...buildCandidate("user:novel", "user", 1), context: "I read a <target>novel</target>" };
      expect(isVocabularyInflectionOf("novel", "book", "en")).toBe(false);
      createChatCompletion.mockImplementation(async (_messages, options) => options.operation === "vocabulary.selection"
        ? { content: "[]" }
        : { content: JSON.stringify([{ id: candidate.id, lemma: "book", translation: "livro", part_of_speech: "noun", sense_status: "known_sense", matchedSenseId: "book-primary" }]) });
      const groups = await groupNewVocabularyCandidates([candidate], [{ lemma: "book", displayText: "book", formsJson: "[]", senseRecords: [{ id: "book-primary", translation: "livro" }] }], "en", "canonical-fresh-to-known");
      const repairItems = JSON.parse(createChatCompletion.mock.calls[1][0][1].content.split("Itens: ")[1]);
      expect(repairItems).toEqual([expect.objectContaining({ id: candidate.id, canonicalRepair: true })]);
      expect(groups[0]).toMatchObject({ lemma: "novel", translation: "", partOfSpeech: "" });
    });

    it("does not replace a known analysis identity or POS through translation repair", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidate = { ...buildCandidate("user:bank", "user", 1), context: "At the <target>bank</target>" };
      createChatCompletion.mockImplementation(async (_messages, options) => options.operation === "vocabulary.selection"
        ? { content: JSON.stringify([{ id: candidate.id, lemma: "bank", translation: "", part_of_speech: "noun", sense_status: "new_sense" }]) }
        : { content: JSON.stringify([{ id: candidate.id, lemma: "other", translation: "margem", part_of_speech: "verb" }]) });
      const groups = await groupNewVocabularyCandidates([candidate], [{ lemma: "bank", displayText: "bank", formsJson: "[]", senses: ["banco"] }], "en", "repair-known-identity");
      expect(groups[0]).toMatchObject({ lemma: "bank", translation: "margem", partOfSpeech: "noun", kind: "new_sense_of_existing" });
    });

    it("retranslates the saved lemma instead of retaining the conjugated contextual gloss", async () => {
      const reviewer = await import("../../lib/learning/meaning-verification");
      vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map());
      profile = { id: "profile-1", fields: { language_code: "es" } };
      messages = [buildMessage("m-debo", "user", "Creo que debo ir", "conversation-debo-fixed")];
      createChatCompletion
        .mockResolvedValueOnce({ content: JSON.stringify([{ id: "user:debo", lemma: "deber", translation: "devo", part_of_speech: "verbo" }]) })
        .mockResolvedValueOnce({ content: JSON.stringify([{ id: "user:debo", translation: "dever" }]) });
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      await saveSelectedVocabulary("conversation-debo-fixed", ["user:debo"]);
      expect(words[0].fields).toMatchObject({ lemma: "deber", display_text: "deber", translation: "dever" });
      expect(senses[0].fields.translation).toBe("dever");
      const repairItems = JSON.parse(createChatCompletion.mock.calls[1][0][1].content.split("Itens: ")[1]);
      expect(repairItems).toEqual([{ id: 'occ:["m-debo","user","debo",1]', lemma: "deber", context: "Creo que <target>debo</target> ir" }]);
    });

    it("does not save a conjugated gloss if dictionary translation fails", async () => {
      const reviewer = await import("../../lib/learning/meaning-verification");
      vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map());
      profile = { id: "profile-1", fields: { language_code: "es" } };
      messages = [buildMessage("m-debo-fail", "user", "Creo que debo ir", "conversation-debo-failed")];
      createChatCompletion
        .mockResolvedValueOnce({ content: JSON.stringify([{ id: "user:debo", lemma: "deber", translation: "devo", part_of_speech: "verbo" }]) })
        .mockRejectedValueOnce(new Error("provider down"));
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      const result = await saveSelectedVocabulary("conversation-debo-failed", ["user:debo"]);
      expect(result.newWordCount).toBe(0);
      expect(words).toHaveLength(0);
      expect(senses).toHaveLength(0);
    });

    it("retries missing translations in small batches before grouping", async () => {
      createChatCompletion
        .mockResolvedValueOnce({
          content: JSON.stringify([{ id: "user:biblioteca", lemma: "biblioteca", translation: "", part_of_speech: "noun" }]),
          tokensUsed: 1
        })
        .mockResolvedValueOnce({
          content: JSON.stringify([{ id: "user:biblioteca", translation: "biblioteca" }]),
          tokensUsed: 1
        });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      const groups = await groupNewVocabularyCandidates([buildCandidate("user:biblioteca", "user", 1)], [], "en");

      expect(createChatCompletion).toHaveBeenCalledTimes(2);
      expect(createChatCompletion.mock.calls[1][1]).toMatchObject({ maxTokens: 800, timeoutMs: 15_000, disableThinking: true });
      expect(groups[0].translation).toBe("biblioteca");
    });

    it("keeps empty translations and logs an error when the fallback also fails", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      createChatCompletion.mockRejectedValue(new Error("provider down"));
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      const groups = await groupNewVocabularyCandidates([buildCandidate("user:working", "user", 1)], [], "en");

      expect(error).toHaveBeenCalled();
      expect(groups[0].translation).toBe("");
    });

    it("skips the fallback call when every candidate already has a translation", async () => {
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:casa", lemma: "casa", translation: "house", part_of_speech: "noun" }]),
        tokensUsed: 1
      });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      await groupNewVocabularyCandidates([buildCandidate("user:casa", "user", 1)], [], "en");

      expect(createChatCompletion).toHaveBeenCalledTimes(1);
    });

    it("aborts the fallback after 2 consecutive failures when the provider is down", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const candidates = Array.from({ length: 11 }, (_, index) => buildCandidate(`user:working${index}`, "user", 1));
      // The analysis chunk answers without translations; with 11 candidates the
      // fallback would need 3 batches of 5, but bails out after 2 consecutive
      // failures: 3 analysis chunks + 2 fallback attempts total.
      createChatCompletion
        .mockResolvedValueOnce({
          content: JSON.stringify(candidates.map((candidate) => ({ id: candidate.id, lemma: candidate.normalized, translation: "" }))),
          tokensUsed: 1
        })
        .mockRejectedValue(new Error("provider down"));
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      await groupNewVocabularyCandidates(candidates, [], "en");

      expect(createChatCompletion).toHaveBeenCalledTimes(5);
      expect(error).toHaveBeenCalled();
    });
  });

  describe("translation requirement", () => {
    it("rejects an invalid meaning even when the lemma did not change", async () => {
      messages = [buildMessage("m-bank-invalid", "user", "bank", "conversation-bank-invalid")];
      createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banana" }]) });
      const reviewer = await import("../../lib/learning/meaning-verification");
      vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map([["user:bank", { verdict: "invalid", reason: "Wrong meaning" }]]));
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      const result = await saveSelectedVocabulary("conversation-bank-invalid", ["user:bank"]);
      expect(result.newWordCount).toBe(0);
      expect(words).toHaveLength(0);
      expect(senses).toHaveLength(0);
    });

    it("revalidates the final normalized family before writing a word or sense", async () => {
      messages = [buildMessage("m-final-pair", "user", "bank", "conversation-final-pair")];
      createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banco" }]) });
      const reviewer = await import("../../lib/learning/meaning-verification");
      vi.mocked(reviewer.verifyVocabularyMeanings)
        .mockResolvedValueOnce(new Map([["user:bank", { verdict: "valid", reason: "analysis approved" }]]))
        .mockResolvedValueOnce(new Map([["bank", { verdict: "invalid", reason: "final pair rejected" }]]));
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      await saveSelectedVocabulary("conversation-final-pair", ["user:bank"]);
      expect(words).toHaveLength(0);
      expect(senses).toHaveLength(0);
    });

    it("does not turn an invalid gloss into a second sense of an existing word", async () => {
      messages = [buildMessage("m-bank-sense-invalid", "user", "bank", "conversation-bank-sense-invalid")];
      words.push({ id: "bank-existing", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco" } });
      senses.push({ id: "bank-financial", fields: { user_id: "user-1", word_id: "bank-existing", translation: "banco", is_primary: true, sense_order: 1 } });
      createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banana", sense_status: "new_sense", matchedSenseId: null }]) });
      const reviewer = await import("../../lib/learning/meaning-verification");
      vi.mocked(reviewer.verifyVocabularyMeanings).mockResolvedValueOnce(new Map([["user:bank", { verdict: "invalid", reason: "Not a meaning" }]]));
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      await saveSelectedVocabulary("conversation-bank-sense-invalid", ["user:bank"]);
      expect(senses).toHaveLength(1);
      expect(words[0].fields.translation).toBe("banco");
    });

    it("does not create a new word when no translation could be generated", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      createChatCompletion.mockResolvedValue({ content: "[]", tokensUsed: 1 });
      messages = [buildMessage("m-solar", "user", "Solar panels")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-no-translation", ["user:solar"]);

      expect(result.newWordCount).toBe(0);
      expect(words).toHaveLength(0);
      expect(createRecord.mock.calls.filter(([table]) => table === "words")).toHaveLength(0);
      expect(error).toHaveBeenCalled();
    });

    it("fills the translation of an existing word that was saved without one", async () => {
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "solar",
          display_text: "solar",
          canonical_key: JSON.stringify(["user-1", "profile-1", "solar"]),
          forms_json: "[]",
          translation: "",
          part_of_speech: "",
          total_uses: 1,
          last_used_at: "2026-07-01T10:00:00.000Z",
          first_used_at: "2026-07-01T10:00:00.000Z"
        }
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:solar", lemma: "solar", translation: "solar", part_of_speech: "adjective" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-solar-2", "user", "Solar panels")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-fill-translation", ["user:solar"]);

      expect(result.newWordCount).toBe(0);
      expect(result.updatedWordCount).toBe(1);
      expect(words[0].fields.translation).toBe("solar");
    });
  });

  describe("shared analysis cache", () => {
    it("reuses the picker analysis when saving so lemmas cannot diverge", async () => {
      profile = { id: "profile-1", fields: { language_code: "en" } };
      messages = [
        buildMessage("m-user", "user", "I worked yesterday"),
        buildMessage("m-assistant", "assistant", "Working is fun")
      ];
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:worked", lemma: "Work", translation: "trabalhar", part_of_speech: "verb" },
          { id: "user:yesterday", lemma: "yesterday", translation: "ontem", part_of_speech: "adverb" },
          { id: "assistant:working", lemma: "work", translation: "trabalhar", part_of_speech: "verb" },
          { id: "assistant:fun", lemma: "fun", translation: "diversão", part_of_speech: "noun" }
        ]),
        tokensUsed: 1
      });
      const { getConversationVocabularyGroups, saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const groups = await getConversationVocabularyGroups("conversation-cache");
      expect(groups.map((group) => group.lemma)).toContain("work");
      expect(createChatCompletion).toHaveBeenCalledTimes(2);

      const result = await saveSelectedVocabulary("conversation-cache", ["user:worked"]);

      expect(createChatCompletion).toHaveBeenCalledTimes(2);
      expect(result.newWordCount).toBe(1);
      expect(words[0].fields.lemma).toBe("work");
      expect(words[0].fields.translation).toBe("trabalhar");
    });
  });

  describe("candidate ranking", () => {
    it("ranks learner words by frequency before assistant words when capping", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = [
        ...Array.from({ length: 5 }, (_, index) => buildCandidate(`assistant:a${index}`, "assistant", 9)),
        ...Array.from({ length: 80 }, (_, index) => buildCandidate(`user:u${index}`, "user", 1))
      ];

      const groups = await groupNewVocabularyCandidates(candidates, [], "en");
      const lemmas = groups.map((group) => group.lemma);

      expect(groups).toHaveLength(80);
      expect(lemmas).toContain("u79");
      expect(lemmas).not.toContain("a0");
    });

    it("ranks more frequent learner words first within the same source", async () => {
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
      const candidates = [
        ...Array.from({ length: 79 }, (_, index) => buildCandidate(`user:rare${index}`, "user", 1)),
        buildCandidate("user:frequent", "user", 7),
        buildCandidate("assistant:overflow", "assistant", 99)
      ];

      const groups = await groupNewVocabularyCandidates(candidates, [], "en");
      const lemmas = groups.map((group) => group.lemma);

      expect(lemmas).toContain("frequent");
      expect(lemmas).not.toContain("overflow");
    });
  });

  describe("save-time family matching", () => {
    it("updates an existing word when the selected form is one of its saved forms", async () => {
      profile = { id: "profile-1", fields: { language_code: "en" } };
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "eat",
          display_text: "eat",
          canonical_key: JSON.stringify(["user-1", "profile-1", "eat"]),
          forms_json: JSON.stringify(["eat", "ate", "eaten"]),
          translation: "comer",
          total_uses: 2,
          last_used_at: "2026-07-01T10:00:00.000Z",
          first_used_at: "2026-07-01T10:00:00.000Z"
        }
      });
      messages = [buildMessage("m-eat", "user", "I have eaten lunch")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-forms", ["user:eaten"]);

      expect(result.newWordCount).toBe(0);
      expect(result.updatedWordCount).toBe(1);
      expect(words).toHaveLength(1);
      expect(words[0].fields.lemma).toBe("eat");
      expect(JSON.parse(String(words[0].fields.forms_json))).toContain("eaten");
    });
  });

  describe("feedback count resilience", () => {
    it("still resolves the save when the daily feedback bump fails", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      addSavedWordsToDailyFeedback.mockRejectedValue(new Error("teable down"));
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:solar", lemma: "solar", translation: "solar", part_of_speech: "adjective" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-solar", "user", "Solar panels")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-feedback-failure", ["user:solar"]);

      expect(result.newWordCount).toBe(1);
      expect(words).toHaveLength(1);
      expect(addSavedWordsToDailyFeedback).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalled();
    });
  });

  describe("SRS decoupling", () => {
    function pushReviewWord(id: string, fields: Record<string, unknown>) {
      words.push({
        id,
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "cafe",
          display_text: "cafe",
          canonical_key: JSON.stringify(["user-1", "profile-1", "cafe"]),
          forms_json: "[]",
          translation: "café",
          part_of_speech: "noun",
          total_uses: 5,
          familiarity_score: 6,
          ...fields
        }
      });
      messages = [buildMessage(`m-${id}`, "user", "cafe culture")];
    }

    it("no longer rewrites review_due_at when an existing word is saved again", async () => {
      pushReviewWord("word-future", { review_state: "review", review_due_at: "2099-01-01T09:00:00.000Z", review_interval_days: 30, review_streak: 5, review_ease: 2.5 });
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      await saveSelectedVocabulary("conversation-srs-1", ["user:cafe"]);

      const wordUpdates = updateRecord.mock.calls.filter(([table, id]) => table === "words" && id === "word-future");
      expect(wordUpdates).toHaveLength(1);
      expect(wordUpdates[0][2]).not.toHaveProperty("review_due_at");
      expect(words[0].fields.review_due_at).toBe("2099-01-01T09:00:00.000Z");
    });

    it("credits an implicit review when a due graduated word is used correctly", async () => {
      pushReviewWord("word-due", { review_state: "review", review_due_at: "2020-01-01T09:00:00.000Z", review_interval_days: 30, review_streak: 5, review_ease: 2.5 });
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      await saveSelectedVocabulary("conversation-srs-2", ["user:cafe"]);

      const payload = updateRecord.mock.calls.find(([table, id]) => table === "words" && id === "word-due")?.[2] as Record<string, unknown>;
      expect(payload).toMatchObject({ review_version: "srs-v2", review_state: "review", review_streak: 6 });
      expect(payload.implicit_review_at).toBeTruthy();
      expect(payload.review_interval_days as number).toBeGreaterThanOrEqual(67);
      expect(payload.review_interval_days as number).toBeLessThanOrEqual(83);
      expect(new Date(payload.review_due_at as string).getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe("new sense of an existing word", () => {
    const BANK_FAMILY = {
      id: "word-1",
      lemma: "bank",
      displayText: "bank",
      formsJson: "[]",
      senses: ["banco (instituição)"]
    };

    it("keeps a group flagged as a new sense with the existing word reference", async () => {
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:bank", lemma: "bank", translation: "margem (do rio)", part_of_speech: "noun", sense_status: "new_sense" }
        ]),
        tokensUsed: 1
      });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      const groups = await groupNewVocabularyCandidates([buildCandidate("user:bank", "user", 1)], [BANK_FAMILY], "en");

      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({
        kind: "new_sense_of_existing",
        existingWordId: "word-1",
        existingTranslation: "banco (instituição)"
      });
    });

    it("discards a new_sense flag when the normalized translation already exists as a sense", async () => {
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:bank", lemma: "bank", translation: "Banco (Instituição)", part_of_speech: "noun", sense_status: "new_sense" }
        ]),
        tokensUsed: 1
      });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      const groups = await groupNewVocabularyCandidates([buildCandidate("user:bank", "user", 1)], [BANK_FAMILY], "en");

      expect(groups).toHaveLength(0);
    });

    it("keeps discarding known words that the analysis does not flag as a new sense", async () => {
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:bank", lemma: "bank", translation: "banco (instituição)", part_of_speech: "noun", sense_status: "known_sense" }
        ]),
        tokensUsed: 1
      });
      const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");

      const groups = await groupNewVocabularyCandidates([buildCandidate("user:bank", "user", 1)], [BANK_FAMILY], "en");

      expect(groups).toHaveLength(0);
    });

    it("rejects active mobile sense discovery before AI or persistence", async () => {
      const { getConversation } = await import("../../lib/learning/conversations");
      const context = await getConversation("mobile-active-sense-discovery");
      vi.mocked(getConversation).mockResolvedValueOnce({ ...context!, conversation: { ...context!.conversation, fields: { ...context!.conversation.fields, status: "active" } } });
      const { getConversationVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");
      await expect(getConversationVocabularyGroups("mobile-active-sense-discovery", [], { includeNewSenses: true })).rejects.toMatchObject({ status: 409 });
      expect(createChatCompletion).not.toHaveBeenCalled();
      expect(createRecord).not.toHaveBeenCalled();
      expect(updateRecord).not.toHaveBeenCalled();
    });

    it("mobile summary opt-in offers only the new book sense and retains occurrence identity", async () => {
      words.push({ id: "word-book", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "book", display_text: "book", translation: "livro", total_uses: 0 } });
      senses.push({ id: "sense-book-noun", fields: { user_id: "user-1", word_id: "word-book", translation: "livro", part_of_speech: "noun", is_primary: true, total_uses: 0 } });
      messages = [buildMessage("book-turn-1", "user", "Yesterday I went to the bookstore. I bought a book and a telescope."), buildMessage("book-turn-2", "user", "I read my book every night. Tomorrow I will book a hotel.")];
      const { getConversationVocabularyGroups, recordKnownVocabularyUsage, saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
      const { extractContextualVocabularyCandidates } = await import("@talkito/contracts");
      const occurrences = extractContextualVocabularyCandidates(messages, [], "en", "pt-BR").filter(candidate => candidate.normalized === "book");
      expect(occurrences).toHaveLength(3);
      await recordKnownVocabularyUsage("mobile-summary-book-senses-red");
      expect(words[0].fields.total_uses).toBe(3);
      expect(createChatCompletion).not.toHaveBeenCalled();
      createChatCompletion.mockResolvedValue({ content: JSON.stringify(occurrences.map((candidate, index) => ({ id: candidate.id, lemma: "book", translation: index === 2 ? "reservar" : "livro", part_of_speech: index === 2 ? "verb" : "noun", sense_status: index === 2 ? "new_sense" : "known_sense", matchedSenseId: index === 2 ? null : "sense-book-noun" }))), tokensUsed: 1 });
      // Proposed additive contract. Default callers retain the existing fast path.
      const groups = await getConversationVocabularyGroups("mobile-summary-book-senses-red", undefined, { includeNewSenses: true });
      expect(groups.filter(group => group.lemma === "book")).toEqual([expect.objectContaining({ lemma: "book", translation: "reservar", kind: "new_sense_of_existing", existingWordId: "word-book", existingTranslation: "livro", candidateIds: [occurrences[2].id], occurrenceCount: 1 })]);
      const selectionBatches = createChatCompletion.mock.calls.filter(call => call[1]?.operation === "vocabulary.selection").map(call => JSON.parse(String(call[0][1].content).split("Itens: ")[1]) as Array<{ id: string }>);
      expect(selectionBatches.flat().length).toBeGreaterThan(20);
      const bookIds = new Set(occurrences.map(candidate => candidate.id));
      for (const batch of selectionBatches) {
        if (batch.some(candidate => bookIds.has(candidate.id))) {
          expect(batch.length).toBeLessThanOrEqual(5);
          expect(batch.every(candidate => bookIds.has(candidate.id))).toBe(true);
        } else expect(batch.length).toBeLessThanOrEqual(20);
      }
      // Summary discovery credits only existing senses; no new sense is created.
      expect(words[0].fields.total_uses).toBe(3);
      expect(senses).toHaveLength(1);
      expect(senses[0].fields.total_uses).toBe(2);
      expect(usageSummaries[0].fields.last_used_at).toBe("2026-07-10T10:00:00.000Z");
      const analysisCalls = createChatCompletion.mock.calls.length;
      await getConversationVocabularyGroups("mobile-summary-book-senses-red", occurrences.map(candidate => candidate.id), { includeNewSenses: true });
      expect(createChatCompletion).toHaveBeenCalledTimes(analysisCalls);
      expect(senses[0].fields.total_uses).toBe(2);
      await saveSelectedVocabulary("mobile-summary-book-senses-red", [occurrences[2].id]);
      await saveSelectedVocabulary("mobile-summary-book-senses-red", [occurrences[2].id]);
      await recordKnownVocabularyUsage("mobile-summary-book-senses-red");
      expect(words).toHaveLength(1);
      expect(words[0].fields.total_uses).toBe(3);
      expect(senses).toHaveLength(2);
      expect(senses.find(sense => sense.fields.translation === "livro")?.fields.total_uses).toBe(2);
      expect(senses.find(sense => sense.fields.translation === "reservar")?.fields.total_uses).toBe(1);
      expect(usageSummaries[0].fields.correct_use_count).toBe(3);
    });

    it("does not analyze known words or offer automatic new senses from conversation groups", async () => {
      profile = { id: "profile-1", fields: { language_code: "en" } };
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco (instituição)",
          total_uses: 3
        }
      });
      senses.push({
        id: "sense-1",
        fields: {
          word_id: "word-1",
          translation: "banco (instituição)",
          is_primary: true,
          sense_order: 1
        }
      });
      messages = [buildMessage("m-bank", "user", "I sat on the bank of the river")];
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:bank", lemma: "bank", translation: "margem (do rio)", part_of_speech: "noun", sense_status: "new_sense" }
        ]),
        tokensUsed: 1
      });
      const { getConversationVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");

      const groups = await getConversationVocabularyGroups("conversation-new-sense-stored");
      const bank = groups.find((group) => group.lemma === "bank");

      expect(bank).toBeUndefined();
      for (const [chatMessages] of createChatCompletion.mock.calls) {
        const payload = String(chatMessages[1].content);
        expect(payload).not.toContain('"id":"user:bank"');
      }
    });

    it("does not analyze legacy known words without word_senses rows", async () => {
      profile = { id: "profile-1", fields: { language_code: "en" } };
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco (instituição)",
          total_uses: 3
        }
      });
      messages = [buildMessage("m-bank", "user", "I sat on the bank of the river")];
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:bank", lemma: "bank", translation: "margem (do rio)", part_of_speech: "noun", sense_status: "new_sense" }
        ]),
        tokensUsed: 1
      });
      const { getConversationVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");

      const groups = await getConversationVocabularyGroups("conversation-new-sense-legacy");
      const bank = groups.find((group) => group.lemma === "bank");

      expect(bank).toBeUndefined();
      for (const [chatMessages] of createChatCompletion.mock.calls) {
        const payload = String(chatMessages[1].content);
        expect(payload).not.toContain('"id":"user:bank"');
      }
    });
  });

  describe("assistant words exclusion", () => {
    it("rejects saving candidates that only the assistant used", async () => {
      messages = [buildMessage("m-ai", "assistant", "Serendipity ephemeral")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      await expect(saveSelectedVocabulary("conversation-ai-only", ["assistant:serendipity"])).rejects.toThrow("Selecione ao menos uma palavra.");
      expect(words).toHaveLength(0);
    });

    it("does not offer assistant-only words in the picker groups", async () => {
      messages = [
        buildMessage("m-user", "user", "I enjoyed the concert"),
        buildMessage("m-ai", "assistant", "Serendipity ephemeral")
      ];
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([
          { id: "user:enjoyed", lemma: "enjoy", translation: "curtir", part_of_speech: "verb" },
          { id: "user:concert", lemma: "concert", translation: "show", part_of_speech: "noun" },
          { id: "assistant:serendipity", lemma: "serendipity", translation: "serendipidade", part_of_speech: "noun" }
        ]),
        tokensUsed: 1
      });
      const { getConversationVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");

      const groups = await getConversationVocabularyGroups("conversation-ai-picker");

      expect(groups.every((group) => group.source === "user")).toBe(true);
      expect(groups.map((group) => group.lemma)).not.toContain("serendipity");
    });
  });

  describe("scoped reads", () => {
    it("saves using scoped queries instead of full-table scans", async () => {
      words.push({
        id: "word-other-user",
        fields: {
          user_id: "user-2",
          language_profile_id: "profile-2",
          lemma: "solar",
          display_text: "solar",
          canonical_key: JSON.stringify(["user-2", "profile-2", "solar"]),
          forms_json: "[]",
          translation: "solar",
          total_uses: 9
        }
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:solar", lemma: "solar", translation: "solar", part_of_speech: "adjective" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-solar", "user", "Solar panels")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const result = await saveSelectedVocabulary("conversation-scoped", ["user:solar"]);

      expect(result.newWordCount).toBe(1);
      expect(listRecordsWhereAll).toHaveBeenCalled();
      // Sem full-table scan de words nem de wordUsageSummaries no fluxo.
      expect(listRecords.mock.calls.filter(([table]) => table === "words" || table === "wordUsageSummaries")).toHaveLength(0);
      // A palavra de outro usuário não foi tocada.
      expect(words.find((word) => word.id === "word-other-user")?.fields.total_uses).toBe(9);
    });

    it("never full-scans wordSenses, even when creating a new sense", async () => {
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco",
          total_uses: 2
        }
      });
      senses.push({
        id: "sense-1",
        fields: {
          word_id: "word-1",
          sense_key: JSON.stringify(["user-1", "profile-1", "bank", "banco"]),
          translation: "banco",
          is_primary: true,
          sense_order: 1
        }
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "margem", part_of_speech: "noun", sense_status: "new_sense" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-bank", "user", "The bank of the river")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      await saveSelectedVocabulary("conversation-new-sense-no-scan", ["user:bank"]);

      expect(listRecords.mock.calls.filter(([table]) => table === "wordSenses")).toHaveLength(0);
      const created = senses.find((sense) => sense.fields.translation === "margem");
      expect(created?.fields.sense_order).toBe(2);
    });
  });

  describe("per-sense usage counting", () => {
    it("creates the primary sense of a new word already carrying the session usage count", async () => {
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:solar", lemma: "solar", translation: "solar", part_of_speech: "adjective" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-1", "user", "Solar panels"), buildMessage("m-2", "user", "Solar energy")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      await saveSelectedVocabulary("conversation-sense-count-new", ["user:solar"]);

      expect(senses).toHaveLength(1);
      expect(senses[0].fields.total_uses).toBe(2);
    });

    it("increments the matching existing sense instead of creating a duplicate", async () => {
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco",
          total_uses: 3
        }
      });
      senses.push({
        id: "sense-1",
        fields: {
          word_id: "word-1",
          sense_key: JSON.stringify(["user-1", "profile-1", "bank", "banco"]),
          translation: "banco",
          is_primary: true,
          sense_order: 1,
          total_uses: 3
        }
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banco", part_of_speech: "noun" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-bank", "user", "I went to the bank")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      await saveSelectedVocabulary("conversation-sense-count-existing", ["user:bank"]);

      expect(senses).toHaveLength(1);
      expect(senses[0].fields.total_uses).toBe(4);
    });

    it("does not double-count the sense when the same conversation is saved twice", async () => {
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco",
          total_uses: 1
        }
      });
      senses.push({
        id: "sense-1",
        fields: {
          word_id: "word-1",
          sense_key: JSON.stringify(["user-1", "profile-1", "bank", "banco"]),
          translation: "banco",
          is_primary: true,
          sense_order: 1,
          total_uses: 1
        }
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banco", part_of_speech: "noun" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-bank", "user", "I went to the bank")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      const first = await saveSelectedVocabulary("conversation-sense-count-retry", ["user:bank"]);
      const second = await saveSelectedVocabulary("conversation-sense-count-retry", ["user:bank"]);

      expect(first.savedCount).toBe(1);
      expect(second.savedCount).toBe(0);
      expect(senses).toHaveLength(1);
      expect(senses[0].fields.total_uses).toBe(2);
    });

    it("rolls back usage when the sense usage increment fails", async () => {
      words.push({
        id: "word-1",
        fields: {
          user_id: "user-1",
          language_profile_id: "profile-1",
          lemma: "bank",
          display_text: "bank",
          canonical_key: JSON.stringify(["user-1", "profile-1", "bank"]),
          forms_json: "[]",
          translation: "banco",
          total_uses: 1
        }
      });
      senses.push({
        id: "sense-1",
        fields: {
          word_id: "word-1",
          sense_key: JSON.stringify(["user-1", "profile-1", "bank", "banco"]),
          translation: "banco",
          is_primary: true,
          sense_order: 1,
          total_uses: 1
        }
      });
      updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
        if (table === "wordSenses") throw new Error("teable down");
        const record = words.find((item) => item.id === id)!;
        record.fields = { ...record.fields, ...fields };
        return record;
      });
      createChatCompletion.mockResolvedValue({
        content: JSON.stringify([{ id: "user:bank", lemma: "bank", translation: "banco", part_of_speech: "noun" }]),
        tokensUsed: 1
      });
      messages = [buildMessage("m-bank", "user", "I went to the bank")];
      const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

      await expect(saveSelectedVocabulary("conversation-sense-count-failure", ["user:bank"])).rejects.toThrow("teable down");
      expect(words[0].fields.total_uses).toBe(1);
      expect(senses[0].fields.total_uses).toBe(1);
      expect(usageSummaries).toHaveLength(0);
    });
  });

  it("analyzes a new sense only when the word is explicitly selected", async () => {
    messages = [buildMessage("selected-message", "user", "I like coffee")];
    words.push({ id: "word-like", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "like", display_text: "like", translation: "como" } });
    createChatCompletion.mockResolvedValue({ content: JSON.stringify([{ id: "user:like", lemma: "like", translation: "gostar", part_of_speech: "verb", sense_status: "new_sense" }]), tokensUsed: 1 });
    const { getSelectedVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");
    const groups = await getSelectedVocabularyGroups("conversation-1", "selected-message", "like");
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: "new_sense_of_existing", existingWordId: "word-like", translation: "gostar" });
    const payload = String(createChatCompletion.mock.calls[0][0][1].content);
    expect(payload).toContain('I <target>like</target> coffee');
    expect(payload).not.toContain('"id":"user:coffee"');
    await expect(getSelectedVocabularyGroups("conversation-1", "selected-message", "absent")).rejects.toThrow("Selecione uma palavra");
  });

  it("surface opt-in credits only validated senses, excludes inflections and preserves usage time on retries", async () => {
    practiceSessions.push({ id: "surface-session", fields: { user_id: "user-1", language_profile_id: "profile-1", conversation_id: "surface-retry", configuration_json: '{"vocabularyModel":"surface-v1"}' } });
    words.push({ id: "surface-bank", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", forms_json: '["banks"]', translation: "banco", total_uses: 0 } });
    senses.push({ id: "surface-financial", fields: { user_id: "user-1", word_id: "surface-bank", translation: "banco", part_of_speech: "noun", is_primary: true, total_uses: 0 } });
    messages = [buildMessage("surface-message", "user", "bank bank banks")];
    const surface = await import("../../lib/learning/surface-vocabulary");
    const analyzed = vi.spyOn(surface, "analyzeSurfaceVocabulary").mockImplementation(async candidates => Object.fromEntries(candidates.map((candidate, index) => [candidate.id, { lemma: candidate.normalized, translation: index === 0 ? "banco" : "margem", partOfSpeech: "noun", ...(index === 0 ? { matchedSenseId: "surface-financial", isNewSense: false } : { isNewSense: true }) }])));
    const { recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    await recordKnownVocabularyUsage("surface-retry", { vocabularyModel: "surface-v1" });
    expect(analyzed.mock.calls[0][0].map(candidate => candidate.normalized)).toEqual(["bank", "bank"]);
    expect(words[0].fields.total_uses).toBe(1);
    expect(senses[0].fields.total_uses).toBe(1);
    expect(usageSummaries[0].fields.last_used_at).toBe("2026-07-10T10:00:00.000Z");
    await recordKnownVocabularyUsage("surface-retry", { vocabularyModel: "surface-v1" });
    expect(words[0].fields.total_uses).toBe(1);
    expect(senses[0].fields.total_uses).toBe(1);
    expect(usageSummaries[0].fields.last_used_at).toBe("2026-07-10T10:00:00.000Z");
  });

  it("surface exact legacy primary is materialized only after explicit identity match without backfilling historical uses", async () => {
    practiceSessions.push({ id: "surface-session", fields: { user_id: "user-1", language_profile_id: "profile-1", conversation_id: "surface-legacy-conversation", configuration_json: '{"vocabularyModel":"surface-v1"}' } });
    words.push({ id: "surface-legacy", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "banks", forms_json: '["banks"]', translation: "banco", total_uses: 8 } });
    messages = [buildMessage("surface-legacy-message", "user", "bank banks")];
    const surface = await import("../../lib/learning/surface-vocabulary");
    const analyzed = vi.spyOn(surface, "analyzeSurfaceVocabulary").mockImplementation(async (candidates, _language, inventory) => {
      expect(inventory[0].senseRecords).toEqual([{ id: "legacy:surface-legacy", translation: "banco", translationLocale: "pt-BR" }]);
      return Object.fromEntries(candidates.map(candidate => [candidate.id, { lemma: candidate.normalized, translation: "banco", partOfSpeech: "noun", matchedSenseId: "legacy:surface-legacy", isNewSense: false }]));
    });
    const { recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    await recordKnownVocabularyUsage("surface-legacy-conversation", { vocabularyModel: "surface-v1" });
    expect(analyzed.mock.calls[0][0].map(candidate => candidate.normalized)).toEqual(["bank"]);
    expect(words[0].fields.total_uses).toBe(9);
    expect(senses).toHaveLength(1);
    expect(senses[0].fields).toMatchObject({ translation: "banco", is_primary: true, total_uses: 1 });
  });

  it("never reinterprets unmarked historical conversations from a request hint", async () => {
    const { getConversationVocabularyInput, resolveConversationVocabularyModel, recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    const surface = await import("../../lib/learning/surface-vocabulary");
    const analyzed = vi.spyOn(surface, "analyzeSurfaceVocabulary");
    expect(await resolveConversationVocabularyModel("historical-unmarked")).toBe("legacy");
    expect((await getConversationVocabularyInput("historical-unmarked")).vocabularyModel).toBe("legacy");
    await recordKnownVocabularyUsage("historical-unmarked", { vocabularyModel: "surface-v1" });
    expect(analyzed).not.toHaveBeenCalled();
    practiceSessions.push({ id: "wrong-user-session", fields: { user_id: "another-user", language_profile_id: "profile-1", conversation_id: "historical-unmarked", configuration_json: '{"vocabularyModel":"surface-v1"}' } });
    expect(await resolveConversationVocabularyModel("historical-unmarked")).toBe("legacy");
  });

  it("surface uncertain proposals stay ineligible and cannot credit uses even when manually submitted", async () => {
    practiceSessions.push({ id: "surface-partial-session", fields: { user_id: "user-1", language_profile_id: "profile-1", conversation_id: "surface-partial", configuration_json: '{"vocabularyModel":"surface-v1"}' } });
    words.push({ id: "partial-bank", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco", total_uses: 0 } });
    messages = [buildMessage("partial-message", "user", "bank book")];
    const surface = await import("../../lib/learning/surface-vocabulary");
    vi.spyOn(surface, "analyzeSurfaceVocabulary").mockImplementation(async candidates => Object.fromEntries(candidates.map(candidate => [candidate.id, { lemma: candidate.normalized, translation: "", partOfSpeech: "", uncertain: true, isNewSense: false }])));
    const { getConversationVocabularyGroups, saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    const { getConversation } = await import("../../lib/learning/conversations");
    vi.mocked(getConversation).mockClear();
    const groups = await getConversationVocabularyGroups("surface-partial");
    expect(getConversation).toHaveBeenCalledTimes(1);
    expect(groups).toEqual([expect.objectContaining({ lemma: "book", translation: "", eligible: false })]);
    expect(groups.unresolvedCount).toBe(2);
    await saveSelectedVocabulary("surface-partial", [groups[0].candidateIds[0], 'user:bank']);
    expect(words[0].fields.total_uses).toBe(0);
    expect(words).toHaveLength(1);
    expect(usageSummaries).toHaveLength(0);
  });

  it("preserves the first and last message dates when hybrid usage is first reconciled in a batch", async () => {
    const { recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    practiceSessions.push({ id: "dates-session", fields: { conversation_id: "dates", user_id: "user-1", language_profile_id: "profile-1", configuration_json: JSON.stringify({ vocabularyModel: "surface-v1", vocabularyPolicy: "word-count-new-only-v1" }) } });
    messages = [buildMessage("dates-first", "user", "bank", "dates"), buildMessage("dates-last", "user", "bank", "dates")];
    messages[0].fields.created_at = "2026-10-19T01:15:15.252Z";
    messages[1].fields.created_at = "2026-10-19T01:15:45.855Z";
    words.push({ id: "dates-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco", total_uses: 0 } });
    await recordKnownVocabularyUsage("dates");
    expect(usageSummaries[0].fields).toMatchObject({ first_used_at: messages[0].fields.created_at, last_used_at: messages[1].fields.created_at, observed_count: 2, correct_use_count: 2 });
    await recordKnownVocabularyUsage("dates");
    expect(words[0].fields.total_uses).toBe(2);
  });

  it("counts known hybrid spellings without AI, sense credit or review changes and remains idempotent", async () => {
    const { recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    practiceSessions.push({ id: "hybrid-session", fields: { conversation_id: "hybrid", user_id: "user-1", language_profile_id: "profile-1", configuration_json: JSON.stringify({ vocabularyModel: "surface-v1", vocabularyPolicy: "word-count-new-only-v1" }) } });
    messages = [buildMessage("hybrid-message", "user", "bank bank", "hybrid")];
    words.push({ id: "hybrid-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco", total_uses: 0, review_state: "review", review_due_at: "2026-01-01T00:00:00.000Z" } });
    senses.push({ id: "hybrid-sense", fields: { user_id: "user-1", word_id: "hybrid-word", translation: "banco", total_uses: 0 } });
    await recordKnownVocabularyUsage("hybrid");
    await recordKnownVocabularyUsage("hybrid");
    expect(createChatCompletion).not.toHaveBeenCalled();
    expect(words[0].fields.total_uses).toBe(2);
    expect(words[0].fields.review_due_at).toBe("2026-01-01T00:00:00.000Z");
    expect(senses[0].fields.total_uses).toBe(0);
    expect(usageSummaries).toHaveLength(1);
    expect(senses).toHaveLength(1);
  });

  it("never sends known hybrid spellings to discovery even when a caller requests new senses", async () => {
    const { getConversationVocabularyGroups } = await import("../../lib/learning/vocabulary-selection");
    practiceSessions.push({ id: "hybrid-session", fields: { conversation_id: "hybrid", user_id: "user-1", language_profile_id: "profile-1", configuration_json: JSON.stringify({ vocabularyModel: "surface-v1", vocabularyPolicy: "word-count-new-only-v1" }) } });
    messages = [buildMessage("hybrid-message", "user", "bank", "hybrid")];
    words.push({ id: "hybrid-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco", total_uses: 0 } });
    expect(await getConversationVocabularyGroups("hybrid", undefined, { includeNewSenses: true })).toEqual([]);
    expect(createChatCompletion).not.toHaveBeenCalled();
    expect(words[0].fields.total_uses).toBe(1);
  });

  it("reconciles a formerly unknown hybrid selection as general uses if another device registered it", async () => {
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    practiceSessions.push({ id: "hybrid-session", fields: { conversation_id: "hybrid", user_id: "user-1", language_profile_id: "profile-1", configuration_json: JSON.stringify({ vocabularyModel: "surface-v1", vocabularyPolicy: "word-count-new-only-v1" }) } });
    messages = [buildMessage("hybrid-message", "user", "bank", "hybrid")];
    words.push({ id: "hybrid-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "bank", display_text: "bank", translation: "banco", total_uses: 0 } });
    await saveSelectedVocabulary("hybrid", ['user:bank']);
    expect(createChatCompletion).not.toHaveBeenCalled();
    expect(words[0].fields.total_uses).toBe(1);
    expect(senses).toHaveLength(0);
  });

  it("credits general uses after a late create conflict without attaching the proposed meaning", async () => {
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    const { extractContextualVocabularyCandidates } = await import("@talkito/contracts");
    const { TeableRequestError } = await import("../../lib/supabase/client");
    practiceSessions.push({ id: "hybrid-session", fields: { conversation_id: "hybrid-late", user_id: "user-1", language_profile_id: "profile-1", configuration_json: JSON.stringify({ vocabularyModel: "surface-v1", vocabularyPolicy: "word-count-new-only-v1" }) } });
    messages = [buildMessage("hybrid-late-message", "user", "bank", "hybrid-late")];
    const candidate = extractContextualVocabularyCandidates(messages, [], 'en')[0];
    createChatCompletion.mockImplementation(async (prompt: Array<{ content: string }>) => ({ content: JSON.stringify([{ id: JSON.parse(prompt[1].content).items[0].id, translation: 'margem', part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }]) }));
    const normalCreate = createRecord.getMockImplementation()!;
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      if (table === 'words') {
        words.push({ id: 'other-device-word', fields: { ...fields, translation: 'banco', total_uses: 0 } });
        throw Object.assign(new TeableRequestError('Concurrent adoption'), { status: 409 });
      }
      return normalCreate(table, fields);
    });
    const result = await saveSelectedVocabulary('hybrid-late', [candidate.id]);
    expect(words).toHaveLength(1);
    expect(words[0].fields.total_uses).toBe(1);
    expect(words[0].fields.translation).toBe('banco');
    expect(senses).toHaveLength(0);
    expect(result.updatedWordCount).toBe(1);
  });

  it("round09 excludes Spanish exact spellings beyond a visible page and serializes repeated confirmations", async () => {
    const { getConversationVocabularyInput, getConversationVocabularyGroups, recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    const { summaryVocabularyRequest } = await import("../../mobile/src/features/summary/contract");
    const spellings = ['tranquila', 'solamente', 'lista', 'tareas', 'debe', 'hay', 'frutas'];
    profile = { id: 'profile-1', fields: { language_code: 'es' } };
    practiceSessions.push({ id: 'round09-session', fields: { conversation_id: 'round09', user_id: 'user-1', language_profile_id: 'profile-1', configuration_json: JSON.stringify({ vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1' }) } });
    messages = [buildMessage('round09-m1', 'user', spellings.join(' '), 'round09'), buildMessage('round09-m2', 'user', 'Tranquila frutas frutas', 'round09')];
    for (let index = 0; index < 1001; index++) words.push({ id: `round09-filler-${index}`, fields: { user_id: 'user-1', language_profile_id: 'profile-1', lemma: `synthetic${index}`, display_text: `synthetic${index}`, total_uses: 0 } });
    for (const spelling of spellings) words.push({ id: `round09-${spelling}`, fields: { user_id: 'user-1', language_profile_id: 'profile-1', lemma: spelling, display_text: spelling, translation: 'fixture', total_uses: 0 } });
    const input = await getConversationVocabularyInput('round09');
    expect(input.words).toHaveLength(1008);
    expect(summaryVocabularyRequest(input)).toMatchObject({ newCandidateIds: [], knownCount: 7, unknownCount: 0, includeNewSenses: false });
    expect(await getConversationVocabularyGroups('round09', undefined, { includeNewSenses: true })).toEqual([]);
    await Promise.all([recordKnownVocabularyUsage('round09'), recordKnownVocabularyUsage('round09'), recordKnownVocabularyUsage('round09')]);
    expect(createChatCompletion).not.toHaveBeenCalled();
    expect(usageSummaries).toHaveLength(7);
    expect(words.find(word => word.id === 'round09-tranquila')?.fields.total_uses).toBe(2);
    expect(words.find(word => word.id === 'round09-frutas')?.fields.total_uses).toBe(3);
    expect(senses).toHaveLength(0);
    expect(listRecordsWhereAll).toHaveBeenCalledWith('words', [{ field: 'user_id', value: 'user-1' }, { field: 'language_profile_id', value: 'profile-1' }]);
  });

  it('confirms hybrid credits while novel-word analysis is still pending', async () => {
    const { getConversationVocabularyGroups } = await import('../../lib/learning/vocabulary-selection');
    const surface = await import('../../lib/learning/surface-vocabulary');
    practiceSessions.push({ id: 'overlap-session', fields: { conversation_id: 'overlap', user_id: 'user-1', language_profile_id: 'profile-1', configuration_json: JSON.stringify({ vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1' }) } });
    messages = [buildMessage('overlap-message', 'user', 'bank book', 'overlap')];
    words.push({ id: 'overlap-bank', fields: { user_id: 'user-1', language_profile_id: 'profile-1', lemma: 'bank', display_text: 'bank', translation: 'banco', total_uses: 0 } });
    let release!: () => void;
    let credited!: () => void;
    const credits = new Promise<void>(resolve => { credited = resolve; });
    const normalCreate = createRecord.getMockImplementation()!;
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      const result = await normalCreate(table, fields);
      if (table === 'wordUsageSummaries') credited();
      return result;
    });
    vi.spyOn(surface, 'analyzeSurfaceVocabulary').mockImplementation(async candidates => {
      await new Promise<void>(resolve => { release = resolve; });
      return Object.fromEntries(candidates.map(candidate => [candidate.id, { lemma: candidate.normalized, translation: 'livro', partOfSpeech: 'noun', isNewSense: true }]));
    });
    const pending = getConversationVocabularyGroups('overlap');
    await credits;
    expect(words[0].fields.total_uses).toBe(1);
    release();
    const groups = await pending;
    expect(groups).toEqual([expect.objectContaining({ displayText: 'book', translation: 'livro' })]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
