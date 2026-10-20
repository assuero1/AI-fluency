import { contextualVocabularyAiFixture } from "../helpers/contextual-vocabulary-ai";
import { applyVocabularyAdoptionsDouble, durableVocabularyUsageDouble } from "../helpers/durable-vocabulary-usage";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ai: vi.fn(),
  listRecords: vi.fn(),
  listRecordsWhere: vi.fn(),
  listRecordsWhereAll: vi.fn(),
  getRecord: vi.fn(),
  createRecord: vi.fn(),
  updateRecord: vi.fn(),
  getConversation: vi.fn(),
  words: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  senses: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  summaries: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  rpcFailure: "" as "" | "before" | "response",
  summaryWrites: 0
}));

vi.mock("../../lib/ai/client", () => ({ createChatCompletion: async (...args: Parameters<typeof mocks.ai>) => contextualVocabularyAiFixture(await mocks.ai(...args), args[0]) }));
vi.mock("../../lib/learning/conversations", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/learning/conversations")>();
  return { ...original, getConversation: mocks.getConversation };
});
vi.mock("../../lib/learning/feedback", () => ({ addSavedWordsToDailyFeedback: vi.fn(async () => undefined) }));
vi.mock("../../lib/supabase/client", () => ({
  TeableRequestError: class TeableRequestError extends Error {
    constructor(message: string, public status: number) { super(message); }
  },
  getTeableClient: () => ({
    listRecords: mocks.listRecords,
    listAllRecords: mocks.listRecords,
    listRecordsWhere: mocks.listRecordsWhere,
    listRecordsWhereAll: mocks.listRecordsWhereAll,
    getRecord: mocks.getRecord,
    createRecord: mocks.createRecord,
    applyVocabularyAdoptionsToFeedback: (conversationId: string) => applyVocabularyAdoptionsDouble({ words: mocks.words, summaries: mocks.summaries }, conversationId),
    recordVocabularyUsageDurably: async (...args: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>) => {
      if (mocks.rpcFailure === "before") { mocks.rpcFailure = ""; throw new Error("injected before commit"); }
      const result = await durableVocabularyUsageDouble({ words: mocks.words, senses: mocks.senses, summaries: mocks.summaries }, mocks.createRecord, mocks.updateRecord)(...args);
      if (mocks.rpcFailure === "response") { mocks.rpcFailure = ""; throw new Error("injected response lost"); }
      return result;
    },
    updateRecord: mocks.updateRecord
  })
}));
vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return {
    verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings),
    assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings)
  };
});

describe("audit: vocabulary retry after a partial write", () => {
  beforeEach(() => {
    mocks.words.splice(0);
    mocks.senses.splice(0);
    mocks.summaries.splice(0);
    mocks.summaryWrites = 0;
    mocks.rpcFailure = "";
    vi.clearAllMocks();
    mocks.ai.mockResolvedValue({
      content: JSON.stringify([{ id: "user:work", lemma: "work", translation: "trabalhar", part_of_speech: "verb" }]),
      tokensUsed: 1
    });
    mocks.getConversation.mockResolvedValue({
      conversation: { id: "audit-conversation", fields: { user_id: "user-1", language_profile_id: "profile-1", status: "completed" } },
      profile: { id: "profile-1", fields: { language_code: "en" } },
      messages: [{ id: "message-1", fields: { role: "user", text: "work" } }],
      corrections: []
    });
    const tableRecords = (table: string) => table === "words" ? mocks.words : table === "wordSenses" ? mocks.senses : mocks.summaries;
    mocks.listRecords.mockImplementation(async (table: string) => [...tableRecords(table)]);
    mocks.listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) =>
      tableRecords(table).filter(record => String(record.fields[field] ?? "") === value)
    );
    mocks.listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) =>
      tableRecords(table).filter(record => filters.every(({ field, value }) => String(record.fields[field] ?? "") === value))
    );
    mocks.getRecord.mockRejectedValue(new Error("not found"));
    mocks.createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      if (table === "wordUsageSummaries" && mocks.summaryWrites++ === 0) {
        throw new Error("simulated usage summary write failure");
      }
      const target = tableRecords(table);
      const record = { id: `${table}-${target.length + 1}`, fields: { ...fields } };
      target.push(record);
      return record;
    });
    mocks.updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      const record = tableRecords(table).find(item => item.id === id);
      if (!record) throw new Error(`missing ${table} record ${id}`);
      Object.assign(record.fields, fields);
      return record;
    });
  });

  it("does not credit a word or sense twice when the usage summary fails once", async () => {
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");

    await expect(saveSelectedVocabulary("audit-conversation", ["user:work"]))
      .rejects.toThrow("simulated usage summary write failure");
    expect(mocks.words[0].fields.total_uses).toBe(0);
    expect(mocks.senses[0].fields.total_uses).toBe(0);
    expect(mocks.summaries).toHaveLength(0);

    await saveSelectedVocabulary("audit-conversation", ["user:work"]);

    expect(mocks.words[0].fields.total_uses).toBe(1);
    expect(mocks.senses[0].fields.total_uses).toBe(1);
    expect(mocks.summaries).toHaveLength(1);
    expect(mocks.summaries[0].fields.correct_use_count).toBe(1);
  });
  it.each(["before", "response"] as const)("retries %s commit failure after process restart without duplicate credit", async (stage) => {
    mocks.summaryWrites = 1;
    mocks.rpcFailure = stage;
    let api = await import("../../lib/learning/vocabulary-selection");
    await expect(api.saveSelectedVocabulary("audit-conversation", ["user:work"]))
      .rejects.toThrow(stage === "before" ? "injected before commit" : "injected response lost");
    expect(mocks.words[0].fields.total_uses).toBe(stage === "before" ? 0 : 1);
    expect(mocks.senses[0].fields.total_uses).toBe(stage === "before" ? 0 : 1);
    vi.resetModules();
    api = await import("../../lib/learning/vocabulary-selection");
    await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(mocks.words[0].fields.total_uses).toBe(1);
    expect(mocks.senses[0].fields.total_uses).toBe(1);
    expect(mocks.summaries).toHaveLength(1);
  });

  it("preserves unsummarized legacy credits and adds only the new conversation delta", async () => {
    mocks.summaryWrites = 1;
    mocks.words.push({ id: "legacy-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "work", display_text: "work", translation: "trabalhar", total_uses: 7 } });
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    await saveSelectedVocabulary("audit-conversation", ["user:work"]);
    await saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(mocks.words[0].fields.total_uses).toBe(8);
    expect(mocks.summaries).toHaveLength(1);
  });

  it("credits a sense after known-only usage without crediting the word again", async () => {
    mocks.summaryWrites = 1;
    mocks.words.push({ id: "known-word", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "work", display_text: "work", translation: "trabalhar", total_uses: 0 } });
    const { saveSelectedVocabulary, recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    await recordKnownVocabularyUsage("audit-conversation");
    expect(mocks.words[0].fields.total_uses).toBe(1);
    await saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(mocks.words[0].fields.total_uses).toBe(1);
    expect(mocks.senses[0].fields.total_uses).toBe(1);
    expect(mocks.summaries).toHaveLength(1);
  });

});
