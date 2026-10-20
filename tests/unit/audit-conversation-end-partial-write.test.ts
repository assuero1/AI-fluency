import { beforeEach, describe, expect, it, vi } from "vitest";

type TestRecord = { id: string; fields: Record<string, unknown> };

const createChatCompletion = vi.fn();
const listRecords = vi.fn();
const listAllRecords = vi.fn();
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn();
const getRecord = vi.fn();
const createRecord = vi.fn();
const updateRecord = vi.fn();
const createEvent = vi.fn();
const getConversation = vi.fn();

const awardXp = vi.fn();
const awardQuestXpIfNew = vi.fn();
vi.mock("../../lib/learning/xp", () => ({ awardXp, awardQuestXpIfNew, XP_AMOUNTS: { conversation: 20 } }));
vi.mock("../../lib/learning/achievements", () => ({ evaluateAchievements: vi.fn(async () => []) }));
vi.mock("../../lib/learning/quests", () => ({ collectQuestInputs: vi.fn(async () => ({ dayStamp: "2026-10-15" })), buildDailyQuests: vi.fn(() => []) }));
vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ listRecords, listAllRecords, listRecordsWhere, listRecordsWhereAll, getRecord, createRecord, updateRecord, createEvent })
}));
vi.mock("../../lib/learning/conversations", () => ({ getConversation, startConversation: vi.fn() }));
vi.mock("../../lib/learning/home", () => ({}));
vi.mock("../../lib/learning/profile", () => ({
  getActiveLanguageProfile: vi.fn(),
  getSessionUser: vi.fn(async () => ({ id: "user-1", fields: { timezone: "America/Sao_Paulo" } })),
  getDailyNewCardsQuota: vi.fn(() => 10)
}));
vi.mock("../../lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("../../lib/learning/flashcards", () => ({}));

describe("AUD-007 / AUD-010 endConversation partial writes", () => {
  let conversation: TestRecord;
  let dailyFeedbacks: TestRecord[];
  let conversations: TestRecord[];

  beforeEach(() => {
    conversation = {
      id: "conversation-1",
      fields: {
        Name: "Rotina",
        user_id: "user-1",
        language_profile_id: "profile-1",
        status: "active",
        mode: "free_talk",
        started_at: "2026-07-10T09:00:00.000Z"
      }
    };
    dailyFeedbacks = [];
    conversations = [conversation];
    vi.clearAllMocks();
    awardXp.mockReset().mockResolvedValue(undefined);
    awardQuestXpIfNew.mockReset().mockResolvedValue(undefined);
    createChatCompletion.mockResolvedValue({ content: "{}", tokensUsed: 1 });
    getConversation.mockImplementation(async (id: string) => id === conversation.id
      ? {
          conversation,
          topicTitle: "Rotina",
          messages: [{ id: "message-1", fields: { role: "user", text: "hello there" } }],
          corrections: [],
          profile: { id: "profile-1", fields: { language_code: "en" } }
        }
      : null);
    listRecords.mockImplementation(async (table: string) => table === "dailyFeedbacks"
      ? [...dailyFeedbacks]
      : table === "conversations"
        ? [...conversations]
        : []);
    listAllRecords.mockImplementation(async () => []);
    const tableRecords = (table: string) =>
      table === "dailyFeedbacks" ? dailyFeedbacks : table === "conversations" ? conversations : [];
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
    createEvent.mockResolvedValue(undefined);
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      const record = { id: `${table}-${dailyFeedbacks.length + 1}`, fields: { ...fields } };
      if (table === "dailyFeedbacks") dailyFeedbacks.push(record);
      return record;
    });
    updateRecord.mockImplementation(async (table: string, id: string, fields: Record<string, unknown>) => {
      const target = (table === "conversations" ? conversations : dailyFeedbacks).find((item) => item.id === id)!;
      Object.assign(target.fields, fields);
      return target;
    });
  });

  it("repairs feedback after its write fails but completed status has committed", async () => {
    const normalCreate = createRecord.getMockImplementation()!;
    createRecord.mockImplementationOnce(async () => { throw new Error("injected feedback failure"); });
    const { endConversation } = await import("../../lib/learning/feedback");
    await expect(endConversation("conversation-1")).rejects.toThrow("injected feedback failure");
    expect(conversation.fields.status, 'must not publish completed without feedback').toBe("active");
    expect(dailyFeedbacks).toHaveLength(0);
    createRecord.mockImplementation(normalCreate);
    await expect(endConversation("conversation-1"), "retry should recover missing feedback").resolves.toHaveProperty("dailyFeedback.id");
    expect(dailyFeedbacks).toHaveLength(1);
  });

  it('repairs an already completed legacy conversation with missing feedback without paying XP again', async () => {
    conversation.fields.status = 'completed';
    conversation.fields.ended_at = '2026-07-10T09:01:00.000Z';
    const { endConversation } = await import('../../lib/learning/feedback');
    await expect(endConversation('conversation-1')).resolves.toHaveProperty('dailyFeedback.id');
    expect(dailyFeedbacks).toHaveLength(1);
    expect(conversation.fields.status).toBe('completed');
    expect(awardXp).not.toHaveBeenCalled();
  });

  it('does not aggregate feedback twice if the status update fails after saving it', async () => {
    const update = updateRecord.getMockImplementation()!;
    let failed = false;
    updateRecord.mockImplementation(async (...args) => {
      if (args[0] === 'conversations' && !failed) { failed = true; throw new Error('injected status failure'); }
      return update(...args);
    });
    const { endConversation } = await import('../../lib/learning/feedback');
    await expect(endConversation('conversation-1')).rejects.toThrow('injected status failure');
    const feedbackBefore = structuredClone(dailyFeedbacks[0]);
    await endConversation('conversation-1');
    expect(dailyFeedbacks).toHaveLength(1);
    expect(dailyFeedbacks[0]).toEqual(feedbackBefore);
    expect(conversation.fields.status).toBe('completed');
  });

  it("retries transient XP failure after completion without duplicating feedback", async () => {
    awardXp.mockRejectedValueOnce(new Error("injected XP failure")).mockResolvedValue(undefined);
    const { endConversation } = await import("../../lib/learning/feedback");
    await endConversation("conversation-1");
    expect(conversation.fields.status).toBe("completed");
    expect(awardXp).toHaveBeenCalledTimes(1);
    await endConversation("conversation-1");
    expect(dailyFeedbacks).toHaveLength(1);
    expect(awardXp, "completed retry must recover the missed XP award").toHaveBeenCalledTimes(2);
  });
});
