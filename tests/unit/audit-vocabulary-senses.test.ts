import { contextualVocabularyAiFixture } from "../helpers/contextual-vocabulary-ai";
import { applyVocabularyAdoptionsDouble, durableVocabularyUsageDouble } from "../helpers/durable-vocabulary-usage";
import { beforeEach, describe, expect, it, vi } from "vitest";

const messages = [
  {
    id: "message-user-1",
    fields: {
      user_id: "user-1",
      conversation_id: "conversation-1",
      role: "user" as const,
      text: "Work work WORK café",
      audio_url: "",
      transcript_text: "",
      language_detected: "en",
      tokens_used: 0,
      created_at: "2026-07-10T10:00:00.000Z"
    }
  },
  {
    id: "message-assistant-1",
    fields: {
      user_id: "user-1",
      conversation_id: "conversation-1",
      role: "assistant" as const,
      text: "Work is useful.",
      audio_url: "",
      transcript_text: "",
      language_detected: "en",
      tokens_used: 0,
      created_at: "2026-07-10T10:01:00.000Z"
    }
  },
  {
    id: "message-user-2",
    fields: {
      user_id: "user-1",
      conversation_id: "conversation-1",
      role: "user" as const,
      text: "Worked working",
      audio_url: "",
      transcript_text: "",
      language_detected: "en",
      tokens_used: 0,
      created_at: "2026-07-10T10:02:00.000Z"
    }
  }
];

const words: Array<{ id: string; fields: Record<string, unknown> }> = [];
const occurrences: Array<{ id: string; fields: Record<string, unknown> }> = [];
const senses: Array<{ id: string; fields: Record<string, unknown> }> = [];
const usageSummaries: Array<{ id: string; fields: Record<string, unknown> }> = [];
const users: Array<{ id: string; fields: Record<string, unknown> }> = [];
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn();
const getRecord = vi.fn();
const createRecord = vi.fn();
const updateRecord = vi.fn();
const listRecords = vi.fn();
const createChatCompletion = vi.fn();
let corrections: Array<{ id: string; fields: Record<string, unknown> }> = [];

vi.mock("../../lib/ai/client", () => ({
  createChatCompletion: async (...args: Parameters<typeof createChatCompletion>) => contextualVocabularyAiFixture(await createChatCompletion(...args), args[0])
}));
vi.mock("../../lib/learning/conversations", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/learning/conversations")>();
  return {
    ...original,
    getConversation: vi.fn(async () => ({
      conversation: { id: "conversation-1", fields: { user_id: "user-1", language_profile_id: "profile-1", status: "completed" } },
      profile: { id: "profile-1", fields: { language_code: "en" } },
      messages,
      corrections
    }))
  };
});
vi.mock("../../lib/learning/feedback", () => ({ addSavedWordsToDailyFeedback: vi.fn(async () => undefined) }));
vi.mock("../../lib/supabase/client", () => ({
  TeableRequestError: class TeableRequestError extends Error {},
  getTeableClient: () => ({
    listRecords,
    listAllRecords: listRecords,
    listRecordsWhere,
    listRecordsWhereAll,
    getRecord,
    createRecord,
    applyVocabularyAdoptionsToFeedback: (conversationId: string) => applyVocabularyAdoptionsDouble({ words, summaries: usageSummaries }, conversationId),
    recordVocabularyUsageDurably: (...args: Parameters<ReturnType<typeof durableVocabularyUsageDouble>>) => durableVocabularyUsageDouble({ words, senses, summaries: usageSummaries }, createRecord, updateRecord)(...args),
    updateRecord
  })
}));

describe("audit vocabulary senses", () => {
  beforeEach(() => {
    words.splice(0);
    occurrences.splice(0);
    senses.splice(0);
    usageSummaries.splice(0);
    corrections = [];
    vi.clearAllMocks();
    createChatCompletion.mockResolvedValue({ content: "[]", tokensUsed: 1 });
    listRecords.mockImplementation(async (table: string) => table === "words"
      ? [...words]
      : table === "messages"
        ? [...messages]
        : table === "wordUsageSummaries"
          ? [...usageSummaries]
          : table === "wordSenses"
            ? [...senses]
            : [...occurrences]);
    const tableRecords = (table: string) =>
      table === "words" ? words : table === "wordSenses" ? senses : table === "wordUsageSummaries" ? usageSummaries : users;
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
      const target = table === "words" ? words : table === "wordUsageSummaries" ? usageSummaries : table === "wordSenses" ? senses : occurrences;
      const record = { id: `${table}-${target.length + 1}`, fields: { ...fields } };
      target.push(record);
      return record;
    });
    updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      const source = table === "words" ? words : table === "wordUsageSummaries" ? usageSummaries : table === "wordSenses" ? senses : occurrences;
      const record = source.find((item) => item.id === id)!;
      record.fields = { ...record.fields, ...fields };
      return record;
    });
  });


  it("AUD-011: never credits misspelled workes as correct work usage", async () => {
    messages.splice(0, messages.length, { ...messages[0], fields: { ...messages[0].fields, text: "He workes here" } });
    words.push({ id: "word-work", fields: { user_id: "user-1", language_profile_id: "profile-1", lemma: "work", display_text: "work", translation: "trabalhar", total_uses: 0 } });
    const { recordKnownVocabularyUsage } = await import("../../lib/learning/vocabulary-selection");
    await recordKnownVocabularyUsage("audit-workes");
    expect(words[0].fields.total_uses).toBe(0);
    expect(usageSummaries.reduce((sum, row) => sum + Number(row.fields.correct_use_count ?? 0), 0)).toBe(0);
  });

  it("AUD-006: preserves distinct noun and verb book meanings", async () => {
    createChatCompletion.mockResolvedValue({ content: JSON.stringify([
      { id: "user:book", lemma: "book", translation: "livro", part_of_speech: "noun" },
      { id: "user:booked", lemma: "book", translation: "reservar", part_of_speech: "verb" }
    ]), tokensUsed: 1 });
    const { groupNewVocabularyCandidates } = await import("../../lib/learning/vocabulary-selection");
    const candidate = (normalized: string, context: string) => ({ id: `user:${normalized}`, text: normalized, normalized, source: "user" as const, messageId: normalized, context, occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true });
    const groups = await groupNewVocabularyCandidates([candidate("book", "I read a book"), candidate("booked", "I booked a room")], [], "en");
    expect(groups.map(group => group.translation).sort()).toEqual(["livro", "reservar"]);
  });
  it("AUD-006: persists book and booked as one word with separate sense credits on retry", async () => {
    messages.splice(0, messages.length,
      { ...messages[0], id: "book-message", fields: { ...messages[0].fields, text: "book booked" } });
    createChatCompletion.mockResolvedValue({ content: JSON.stringify([
      { id: "user:book", lemma: "book", translation: "livro", part_of_speech: "noun" },
      { id: "user:booked", lemma: "book", translation: "reservar", part_of_speech: "verb" }
    ]), tokensUsed: 1 });
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    await saveSelectedVocabulary("conversation-1", ["user:book", "user:booked"]);
    await saveSelectedVocabulary("conversation-1", ["user:book", "user:booked"]);
    expect(words).toHaveLength(1);
    expect(words[0].fields.total_uses).toBe(2);
    expect(senses.map(sense => [sense.fields.translation, sense.fields.total_uses]).sort())
      .toEqual([["livro", 1], ["reservar", 1]]);
    expect(usageSummaries).toHaveLength(1);
    expect(usageSummaries[0].fields.correct_use_count).toBe(2);
  });

  it.each([false, true])("AUD-006: same spelling, separate saves and restart (same message=%s)", async (sameMessage) => {
    const base = messages[0];
    messages.splice(0, messages.length, ...(sameMessage
      ? [{ ...base, id: "same-book", fields: { ...base.fields, role: "user" as const, text: "I read a book and book a room" } }]
      : [{ ...base, id: "noun-book", fields: { ...base.fields, role: "user" as const, text: "I read a book" } },
         { ...base, id: "verb-book", fields: { ...base.fields, role: "user" as const, text: "I book a room" } }]));
    const { extractContextualVocabularyCandidates } = await import("@talkito/contracts");
    const books = extractContextualVocabularyCandidates(messages, [], "en").filter(candidate => candidate.normalized === "book");
    expect(books).toHaveLength(2);
    expect(new Set(books.map(candidate => candidate.id)).size).toBe(2);
    expect(books[0].context).toContain("a <target>book</target>");
    expect(books[1].context).toContain("<target>book</target> a room");
    createChatCompletion.mockResolvedValue({ content: JSON.stringify(books.map((candidate, index) => ({
      id: candidate.id, lemma: "book", translation: index ? "reservar" : "livro",
      part_of_speech: index ? "verb" : "noun", sense_status: "new_sense"
    }))), tokensUsed: 1 });
    let api = await import("../../lib/learning/vocabulary-selection");
    const groups = await api.groupNewVocabularyCandidates(books, [], "en");
    expect(groups).toHaveLength(2);
    expect(new Set(groups.map(group => group.id)).size).toBe(2);
    await api.saveSelectedVocabulary("conversation-1", [books[0].id]);
    expect(words[0].fields.total_uses).toBe(1);
    expect(senses).toHaveLength(1);
    vi.resetModules();
    api = await import("../../lib/learning/vocabulary-selection");
    await api.saveSelectedVocabulary("conversation-1", [books[1].id]);
    await api.saveSelectedVocabulary("conversation-1", [books[0].id, books[1].id]);
    expect(words).toHaveLength(1);
    expect(words[0].fields.total_uses).toBe(2);
    expect(senses.map(sense => [sense.fields.translation, sense.fields.total_uses]).sort())
      .toEqual([["livro", 1], ["reservar", 1]]);
    expect(usageSummaries).toHaveLength(1);
    expect(usageSummaries[0].fields.correct_use_count).toBe(2);
    expect(Object.keys(usageSummaries[0].fields.credited_occurrences as object)).toHaveLength(2);
  });

  it("rejects a contextual ID from a message outside the current conversation", async () => {
    const { saveSelectedVocabulary } = await import("../../lib/learning/vocabulary-selection");
    await expect(saveSelectedVocabulary("conversation-1", ['occ:["someone-elses-message","user","book",1]']))
      .rejects.toMatchObject({ status: 422 });
    expect(createRecord).not.toHaveBeenCalled();
  });

});
vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
