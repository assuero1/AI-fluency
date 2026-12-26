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
const updateDailyFeedbackIfSnapshot = vi.fn();
const createEvent = vi.fn();
const getConversation = vi.fn();

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ listRecords, listAllRecords, listRecordsWhere, listRecordsWhereAll, getRecord, createRecord, updateRecord, updateDailyFeedbackIfSnapshot, createEvent })
}));
vi.mock("../../lib/learning/conversations", () => ({ getConversation, startConversation: vi.fn() }));
vi.mock("../../lib/learning/home", () => ({}));
vi.mock("../../lib/learning/profile", () => ({
  getActiveLanguageProfile: vi.fn(),
  getSessionUser: vi.fn()
}));
vi.mock("../../lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("../../lib/learning/flashcards", () => ({}));

describe("endConversation idempotency", () => {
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

  it("creates a single daily feedback when two calls race", async () => {
    const { endConversation } = await import("../../lib/learning/feedback");

    const [first, second] = await Promise.all([
      endConversation("conversation-1"),
      endConversation("conversation-1")
    ]);

    expect(first.redirectTo).toContain("/resumo");
    expect(second.redirectTo).toContain("/resumo");
    expect(dailyFeedbacks).toHaveLength(1);
    expect(createRecord.mock.calls.filter(([table]) => table === "dailyFeedbacks")).toHaveLength(1);
    expect(conversation.fields.status).toBe("completed");
  });

  it("returns the persisted completion without reprocessing once completed", async () => {
    const { endConversation } = await import("../../lib/learning/feedback");

    const first = await endConversation("conversation-1");
    const second = await endConversation("conversation-1");

    expect(dailyFeedbacks).toHaveLength(1);
    expect(createRecord.mock.calls.filter(([table]) => table === "dailyFeedbacks")).toHaveLength(1);
    expect(second.dailyFeedback.id).toBe(first.dailyFeedback.id);
    expect(second.redirectTo).toBe(first.redirectTo);
  });

  it("summarizes only the filtered practice transcript and the interaction mode", async () => {
    getConversation.mockResolvedValue({
      conversation: { ...conversation, fields: { ...conversation.fields, interaction_mode: "simulation" } },
      topicTitle: "Rotina",
      messages: [{ id: "message-1", fields: { role: "user", text: "hello there", channel: "practice" } }],
      corrections: [],
      profile: { id: "profile-1", fields: { language_code: "en" } }
    });
    const { endConversation } = await import("../../lib/learning/feedback");

    await endConversation("conversation-1");

    const summaryCall = createChatCompletion.mock.calls.find((call) =>
      String(call[0][0].content).includes("resumo pedagógico")
    );
    const prompt = String(summaryCall?.[0][1]?.content ?? "");
    expect(prompt).toContain("hello there");
    expect(prompt).toContain("Tipo de interação: simulation");
    expect(prompt).not.toContain("teacher secret");
  });

  it("desconta o tempo pausado da duração gravada", async () => {
    const { endConversation } = await import("../../lib/learning/feedback");
    const pausedMs = 10 * 60 * 1000;

    await endConversation("conversation-1", { pausedMs });

    const expected = Math.max(
      0,
      Math.round((Date.now() - new Date("2026-07-10T09:00:00.000Z").getTime() - pausedMs) / 1000)
    );
    expect(Math.abs(Number(conversation.fields.duration_seconds) - expected)).toBeLessThanOrEqual(1);
  });
  it('overlaps summary generation with credits, waits for durable confirmation, then reads word totals', async () => {
    const { endConversation } = await import('../../lib/learning/feedback');
    let release!: () => void;
    let summaryStarted!: () => void;
    const started = new Promise<void>(resolve => { summaryStarted = resolve; });
    createChatCompletion.mockImplementation(async () => { summaryStarted(); return { content: '{}', tokensUsed: 1 }; });
    const completed = endConversation('conversation-1', { beforeCompletion: () => new Promise<void>(resolve => { release = resolve; }) });
    await started;
    expect(createRecord).not.toHaveBeenCalled();
    expect(listRecordsWhereAll.mock.calls.some(([table]) => table === 'words')).toBe(false);
    release();
    await completed;
    expect(conversation.fields.status).toBe('completed');
    expect(listRecordsWhereAll.mock.calls.some(([table]) => table === 'words')).toBe(true);
  });

  it('includes durably reinforced words in both cached and uncached completion summaries', async () => {
    const { endConversation, getConversationSummary } = await import('../../lib/learning/feedback');
    const reinforced = { id: 'reinforced-work', fields: { user_id: 'user-1', language_profile_id: 'profile-1', lemma: 'work', display_text: 'work', total_uses: 3 } };
    const unused = { id: 'unused-word', fields: { user_id: 'user-1', language_profile_id: 'profile-1', lemma: 'book', total_uses: 0 } };
    let credited = false;
    const defaultScoped = listRecordsWhereAll.getMockImplementation()!;
    const defaultWhere = listRecordsWhere.getMockImplementation()!;
    listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) => table === 'words' ? [reinforced, unused] : defaultScoped(table, filters));
    listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) => {
      if (table !== 'wordUsageSummaries') return defaultWhere(table, field, value);
      expect(credited).toBe(true);
      return [{ id: 'usage', fields: { conversation_id: 'conversation-1', word_id: reinforced.id, observed_count: 3, correct_use_count: 3 } }];
    });
    await endConversation('conversation-1', { beforeCompletion: async () => { credited = true; } });
    const cached = await getConversationSummary('conversation-1');
    const uncached = await getConversationSummary('conversation-1');
    expect(cached.words.map(word => word.id)).toEqual([reinforced.id]);
    expect(uncached.words.map(word => word.id)).toEqual([reinforced.id]);
    expect(cached.unusedWordCount).toBe(1);
    expect(uncached.unusedWordCount).toBe(1);
  });

  it.each(['another user', 'another active profile', 'signed-out session'])('rechecks authorization before returning a cached summary for %s', async () => {
    const { endConversation, getConversationSummary } = await import('../../lib/learning/feedback');
    await endConversation('conversation-1');
    getConversation.mockClear();
    // getConversation returns null when current user/profile cannot access this ID.
    getConversation.mockResolvedValue(null);
    await expect(getConversationSummary('conversation-1')).rejects.toMatchObject({ status: 404 });
    expect(getConversation).toHaveBeenCalledWith('conversation-1');
  });

  it('honors session language compatibility failures before returning a cached summary', async () => {
    const { endConversation, getConversationSummary } = await import('../../lib/learning/feedback');
    await endConversation('conversation-1');
    getConversation.mockRejectedValue(new Error('client_update_required'));
    await expect(getConversationSummary('conversation-1')).rejects.toThrow('client_update_required');
  });

  it('keeps the conversation active and does not persist feedback when credits fail', async () => {
    const { endConversation } = await import('../../lib/learning/feedback');
    await expect(endConversation('conversation-1', { beforeCompletion: async () => { throw Error('credit failed'); } })).rejects.toThrow('credit failed');
    expect(conversation.fields.status).toBe('active');
    expect(createRecord).not.toHaveBeenCalled();
  });

  it('retries concurrent daily archive updates without overwriting another assessment', async () => {
    const { saveDailyFeedback } = await import('../../lib/learning/feedback');
    const existing = { id: 'daily', fields: { user_id: 'user-1', language_profile_id: 'profile-1', date: '2026-07-10', correction_score: 8, fluency_score: 8, new_words_count: 0, content_language_snapshots: JSON.stringify({ previous: { strengths: 'Real previous feedback' } }) } };
    dailyFeedbacks.push(existing);
    updateDailyFeedbackIfSnapshot.mockImplementationOnce(async () => {
      existing.fields.content_language_snapshots = JSON.stringify({ previous: { strengths: 'Real previous feedback' }, concurrent: { strengths: 'Another completed assessment' } });
      return null;
    }).mockImplementationOnce(async (_id: string, _snapshot: string, fields: Record<string, unknown>) => ({ id: 'daily', fields }));
    const summary = { correction_score: 9, fluency_score: 8, strengths: 'You explained your routine.', weaknesses: 'Past tense.', recommended_focus: 'Describe yesterday.', recurring_errors: [], suggested_topics: [] };
    const result = await saveDailyFeedback(conversation as never, [], [], summary, '2026-07-10T10:00:00Z', { feedbacks: [existing] as never, conversations: [], timeZone: 'America/Sao_Paulo', atomic: true });
    const archive = JSON.parse(result.fields.content_language_snapshots!);
    expect(Object.keys(archive)).toEqual(['previous', 'concurrent', 'conversation-1']);
    expect(updateDailyFeedbackIfSnapshot).toHaveBeenCalledTimes(2);
  });

});
