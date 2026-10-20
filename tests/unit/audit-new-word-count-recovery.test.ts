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
  feedbackFailure: "" as "" | "before" | "response",
  feedbackCount: 0,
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
    applyVocabularyAdoptionsToFeedback: async (conversationId: string) => {
      const count = await applyVocabularyAdoptionsDouble({ words: mocks.words, summaries: mocks.summaries }, conversationId, async delta => {
        if (mocks.feedbackFailure === "before") { mocks.feedbackFailure = ""; throw new Error("feedback unavailable"); }
        mocks.feedbackCount += delta;
      });
      if (mocks.feedbackFailure === "response") { mocks.feedbackFailure = ""; throw new Error("feedback response lost"); }
      return count;
    },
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
    mocks.feedbackFailure = "";
    mocks.feedbackCount = 0;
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

  it.each(["before", "response"] as const)("preserves newly adopted word accounting after %s RPC failure and reload", async stage => {
    mocks.summaryWrites = 1;
    mocks.rpcFailure = stage;
    let api = await import("../../lib/learning/vocabulary-selection");
    await expect(api.saveSelectedVocabulary("audit-conversation", ["user:work"])).rejects.toThrow();
    expect(mocks.words).toHaveLength(1);
    vi.resetModules();
    api = await import("../../lib/learning/vocabulary-selection");
    const retried = await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(retried.savedWords).toHaveLength(1);
    expect(mocks.words[0].fields.total_uses).toBe(1);
    expect(retried.newWordCount, "the failed attempt never reported or credited adoption; retry must repair that accounting").toBe(1);
    expect(mocks.feedbackCount).toBe(1);
    await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(mocks.feedbackCount).toBe(1);
  });
  it.each(["before", "response"] as const)("recovers feedback %s failure without duplicate adoption on repeated success", async stage => {
    mocks.summaryWrites = 1;
    mocks.feedbackFailure = stage;
    let api = await import("../../lib/learning/vocabulary-selection");
    const first = await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(first.newWordCount).toBe(1);
    expect(mocks.feedbackCount).toBe(stage === "before" ? 0 : 1);
    vi.resetModules();
    api = await import("../../lib/learning/vocabulary-selection");
    const retry = await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(retry.newWordCount).toBe(1);
    await api.saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(mocks.feedbackCount).toBe(1);
    expect(mocks.words[0].fields.vocabulary_adoption_feedback_applied_at).toBeTruthy();
  });

  it("does not infer adoption from an existing word without a usage summary", async () => {
    mocks.summaryWrites = 1;
    mocks.words.push({ id: "known-before-audit", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "work", display_text: "work", translation: "trabalhar", total_uses: 3 } });
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    const saved = await saveSelectedVocabulary("audit-conversation", ["user:work"]);
    expect(saved.newWordCount).toBe(0);
    expect(mocks.feedbackCount).toBe(0);
  });

});
