import { beforeEach, describe, expect, it, vi } from "vitest";

const createRecord = vi.fn();
const createEvent = vi.fn();
const listRecords = vi.fn();
const listRecordsWhereAll = vi.fn();
const assertPracticeReady = vi.fn();
const getAiConfig = vi.fn();

vi.mock("../../lib/ai/client", () => ({ createChatCompletion: vi.fn() }));
vi.mock("../../lib/ai/config", () => ({ getAiConfig }));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ createRecord, createEvent, listRecords, getRecord: vi.fn() }),
  TeableRequestError: class TeableRequestError extends Error {
    status = 500;
  }
}));
vi.mock("../../lib/learning/profile", () => ({
  getSessionUser: vi.fn(),
  getActiveLanguageProfile: vi.fn()
}));
vi.mock("../../lib/learning/tutor-context", () => ({
  getTutorContext: vi.fn(),
  formatTutorContext: () => ""
}));
vi.mock("../../lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("../../lib/learning/access", () => ({
  assertPracticeReady,
  LearningStateError: class LearningStateError extends Error {
    constructor(
      message: string,
      public status = 400
    ) {
      super(message);
    }
  }
}));
vi.mock("../../lib/learning/conversation-state", () => ({
  isMutableConversationStatus: () => true,
  selectScopedConversation: vi.fn()
}));
vi.mock("../../lib/learning/quick-actions", () => ({ getConversationQuickActionPrompt: vi.fn() }));

const { startConversation } = await import("../../lib/learning/conversations");
const { parseHuntWords } = await import("../../lib/learning/word-hunting");

describe("conversation start configuration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertPracticeReady.mockResolvedValue({
      client: { createRecord, createEvent, listRecords, listRecordsWhereAll, getRecord: vi.fn() },
      user: { id: "user-1", fields: {} },
      profile: { id: "profile-1", fields: { language_code: "en" } }
    });
    getAiConfig.mockResolvedValue({ chatModel: "mock-model" });
    listRecords.mockResolvedValue([]);
    listRecordsWhereAll.mockImplementation(async (table: string) => table === "words" ? listRecords(table) : []);
    createEvent.mockResolvedValue({});
    createRecord.mockImplementation(async (_table: string, fields: Record<string, unknown>) => ({
      id: `record-${createRecord.mock.calls.length}`,
      fields
    }));
  });

  it("starts any owned topic by scoped id even when absent from the first 100 topics", async () => {
    listRecords.mockResolvedValue(Array.from({ length: 100 }, (_, i) => ({ id: `old-${i}`, fields: {} })));
    listRecordsWhereAll.mockResolvedValue([{ id: "topic-new", fields: { user_id: "user-1", language_profile_id: "profile-1", title: "Meu tema" } }]);
    const result = await startConversation({ topicId: "topic-new" });
    expect(listRecordsWhereAll).toHaveBeenCalledWith("topics", [
      { field: "id", value: "topic-new" },
      { field: "user_id", value: "user-1" },
      { field: "language_profile_id", value: "profile-1" }
    ], { limit: 1 });
    expect(listRecords).not.toHaveBeenCalledWith("topics", expect.anything());
    expect(result.conversation.fields).toMatchObject({ topic_id: "topic-new", user_id: "user-1", language_profile_id: "profile-1" });
  });

  it.each([
    { user_id: "user-2", language_profile_id: "profile-1" },
    { user_id: "user-1", language_profile_id: "profile-2" },
  ])("rejects a topic outside the current account/profile: %j", async (fields) => {
    listRecordsWhereAll.mockResolvedValue([{ id: "foreign-topic", fields }]);
    await expect(startConversation({ topicId: "foreign-topic" })).rejects.toMatchObject({ status: 404 });
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("rejects missing topics without starting a session", async () => {
    await expect(startConversation({ topicId: "missing" })).rejects.toMatchObject({ status: 404 });
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("defaults to conversation without a message goal for legacy clients", async () => {
    const result = await startConversation({ mode: "free_conversation", title: "Conversa livre" });

    expect(result.conversation.fields.interaction_mode).toBe("conversation");
    expect(result.conversation.fields.target_user_message_count).toBe(0);
    expect(createRecord).toHaveBeenCalledWith(
      "conversations",
      expect.objectContaining({ interaction_mode: "conversation", target_user_message_count: 0 })
    );
    const practiceSessionCall = createRecord.mock.calls.find((call) => call[0] === "practiceSessions");
    expect(practiceSessionCall).toBeDefined();
    expect(practiceSessionCall![1]).toMatchObject({
      configuration_json: JSON.stringify({ interactionMode: "conversation", targetUserMessageCount: 0, huntWordCount: 0, vocabularyModel: "surface-v1", vocabularyPolicy: "hunt-words-only-v1" })
    });
  });

  it("persists simulation and a target of 8 learner messages", async () => {
    const result = await startConversation({
      mode: "free_conversation",
      title: "Conversa livre",
      interactionMode: "simulation",
      targetUserMessageCount: 8
    });

    expect(result.conversation.fields.interaction_mode).toBe("simulation");
    expect(result.conversation.fields.target_user_message_count).toBe(8);
    expect(createRecord).toHaveBeenCalledWith(
      "conversations",
      expect.objectContaining({ interaction_mode: "simulation", target_user_message_count: 8 })
    );
    const practiceSessionCall = createRecord.mock.calls.find((call) => call[0] === "practiceSessions");
    expect(practiceSessionCall![1]).toMatchObject({
      configuration_json: JSON.stringify({ interactionMode: "simulation", targetUserMessageCount: 8, huntWordCount: 0, vocabularyModel: "surface-v1", vocabularyPolicy: "hunt-words-only-v1" })
    });
    const event = createEvent.mock.calls.find((call) => call[1] === "conversation_started");
    expect(event?.[2]).toMatchObject({ interactionMode: "simulation", targetUserMessageCount: 8 });
  });

  it.each(["roleplay", 1, null])("rejects an explicit invalid interaction mode: %j", async (interactionMode) => {
    await expect(
      startConversation({ mode: "free_conversation", title: "Conversa livre", interactionMode })
    ).rejects.toMatchObject({ status: 422 });
  });

  it.each([-1, 1.5, 51, "10"])("rejects an invalid message target: %j", async (targetUserMessageCount) => {
    await expect(
      startConversation({ mode: "free_conversation", title: "Conversa livre", targetUserMessageCount })
    ).rejects.toMatchObject({ status: 422 });
  });

  it("selects three learned words with no conversation uses", async () => {
    listRecords.mockResolvedValue([
      { id: "word-unused", fields: { lemma: "fresh", translation: "nova", total_uses: 0, review_state: "new" } },
      { id: "word-used", fields: { lemma: "known", translation: "conhecida", total_uses: 4, review_state: "learning" } },
      { id: "word-unused-2", fields: { lemma: "practice", translation: "praticar", total_uses: 0, review_state: "learning" } },
      { id: "word-unused-3", fields: { lemma: "speak", translation: "falar", total_uses: 0, review_state: "review" } },
    ]);

    const result = await startConversation({
      mode: "free_conversation",
      title: "Conversa livre",
      huntWordCount: 3,
    });

    expect(result.huntWords.map((word) => word.wordId)).toEqual(["word-unused-2", "word-unused", "word-unused-3"]);
    expect(result.conversation.fields.hunt_words).toBe(JSON.stringify(result.huntWords));
    expect(parseHuntWords(result.conversation.fields.hunt_words)).toHaveLength(3);
  });

  it("does not start a chat with fewer practice words than requested", async () => {
    listRecords.mockResolvedValue([
      { id: "word-1", fields: { lemma: "fresh", total_uses: 0, review_state: "new" } },
    ]);

    await expect(startConversation({ mode: "free_conversation", title: "Conversa livre", huntWordCount: 3 }))
      .rejects.toMatchObject({ status: 409 });
    expect(createRecord).not.toHaveBeenCalledWith("conversations", expect.anything());
  });

  it.each([-1, 1.5, "2"])("rejects an invalid practice-word count: %j", async (huntWordCount) => {
    await expect(startConversation({ mode: "free_conversation", title: "Conversa livre", huntWordCount }))
      .rejects.toMatchObject({ status: 422 });
  });
  it("persists the vocabulary model only when opted in at conversation creation", async () => {
    await startConversation({ mode: "free_conversation", title: "Conversa livre", vocabularyModel: "surface-v1" });
    const call = createRecord.mock.calls.find(entry => entry[0] === "practiceSessions");
    expect(JSON.parse(call![1].configuration_json)).toMatchObject({ vocabularyModel: "surface-v1", interactionMode: "conversation", targetUserMessageCount: 0 });
    expect(createRecord).toHaveBeenCalledWith("conversations", expect.objectContaining({ _vocabulary_model: "surface-v1" }));
  });

  it("surface hunt words do not inherit legacy inflection aliases", async () => {
    listRecords.mockResolvedValue([{ id: "hunt-buy", fields: { lemma: "buy", display_text: "buy", forms_json: '["bought"]', translation: "comprar", total_uses: 0, review_state: "new" } }]);
    const result = await startConversation({ mode: "free_conversation", title: "Conversa livre", vocabularyModel: "surface-v1", huntWordCount: 1 });
    expect(result.huntWords).toHaveLength(1);
    expect(result.huntWords[0].forms).toEqual([]);
  });

});
