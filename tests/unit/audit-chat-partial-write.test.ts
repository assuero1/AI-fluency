import { beforeEach, describe, expect, it, vi } from "vitest";

type TestRecord = { id: string; fields: Record<string, unknown> };

const createChatCompletion = vi.fn();
const createRecord = vi.fn();
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn(async () => []);
const getRecord = vi.fn();
const createEvent = vi.fn();
const getSessionUser = vi.fn();
const getActiveLanguageProfile = vi.fn();
const getTutorContext = vi.fn();
const translateText = vi.fn(async (text: string) => ({ translation: text }));

vi.mock("../../lib/kokoro/cache", () => ({ warmCaptionedMessage: vi.fn(async () => undefined) }));

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/learning/translation", () => ({ translateText }));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ createRecord, listRecordsWhere, listRecordsWhereAll, getRecord, createEvent }),
  TeableRequestError: class TeableRequestError extends Error {
    status = 500;
  }
}));
vi.mock("../../lib/learning/profile", () => ({ getSessionUser, getActiveLanguageProfile }));
vi.mock("../../lib/learning/tutor-context", () => ({
  getTutorContext,
  formatTutorContext: () => ""
}));
vi.mock("../../lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("../../lib/learning/access", () => ({
  assertPracticeReady: vi.fn(),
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

const { sendConversationMessage } = await import("../../lib/learning/conversations");

describe("AUD-007 chat partial writes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createChatCompletion.mockReset();

    getSessionUser.mockResolvedValue({ id: "user-1", fields: {} });
    getActiveLanguageProfile.mockResolvedValue({
      id: "profile-1",
      fields: { language_code: "en", language_name: "Inglês", level: "B1" }
    });
    getTutorContext.mockResolvedValue({});
    getRecord.mockImplementation(async (table: string, id: string) => {
      if (table === "conversations") {
        return {
          id,
          fields: {
            Name: "Chat",
            user_id: "user-1",
            language_profile_id: "profile-1",
            topic_id: "",
            status: "active",
            started_at: "2026-08-01T00:00:00.000Z"
          }
        };
      }
      return null;
    });
    listRecordsWhere.mockResolvedValue([]);
    createEvent.mockResolvedValue({});
    createRecord.mockImplementation(async (_table: string, fields: Record<string, unknown>): Promise<TestRecord> => ({
      id: `record-${createRecord.mock.calls.length}`,
      fields
    }));
    createChatCompletion.mockResolvedValue({
      content: JSON.stringify({ assistant_reply: "Nice point!", corrections: [], words: [] }),
      tokensUsed: 10
    });
  });

  it("recovers the missing correction when retrying an already persisted assistant turn", async () => {
    const rows: Record<string, TestRecord[]> = { messages: [], corrections: [] };
    let correctionUnavailable = true;
    listRecordsWhere.mockImplementation(async (table: string) => [...(rows[table] ?? [])]);
    createRecord.mockImplementation(async (table: string, fields: Record<string, unknown>) => {
      if (table === "corrections" && correctionUnavailable) throw new Error("injected correction write failure");
      const row = { id: `${table}-${rows[table].length + 1}`, fields: { ...fields } };
      rows[table].push(row);
      return row;
    });
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({
      assistant_reply: "Tell me more about school.", words: [],
      corrections: [{ original: "I goes", corrected: "I went", explanation: "Use o passado." }]
    }), tokensUsed: 10 });
    await expect(sendConversationMessage("conv-1", "I goes to school yesterday.", "audit-request-001"))
      .rejects.toThrow("injected correction write failure");
    expect(rows.messages.map(row => row.fields.role), 'an assistant must not be published before corrections commit').toEqual(["user"]);
    expect(rows.corrections).toHaveLength(0);
    correctionUnavailable = false;
    const retried = await sendConversationMessage("conv-1", "I goes to school yesterday.", "audit-request-001");
    expect(rows.messages).toHaveLength(2);
    expect(retried.corrections, "retry must repair the failed correction write").toHaveLength(1);
    expect(rows.corrections).toHaveLength(1);
  });
});
