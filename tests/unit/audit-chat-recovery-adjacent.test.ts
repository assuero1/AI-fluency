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

  it("repairs a completed conversation missing from an otherwise valid daily feedback row", async () => {
    conversation.fields.status = "completed";
    conversation.fields.ended_at = "2026-07-10T09:01:00.000Z";
    dailyFeedbacks.push({ id: "daily-other", fields: {
      user_id: "user-1", language_profile_id: "profile-1", date: "2026-07-10",
      feedback_date: "2026-07-10", correction_score: 90, fluency_score: 90,
      content_language_snapshots: JSON.stringify({ "other-conversation": { nativeLanguageCode: "pt-BR" } })
    } });
    const { endConversation } = await import("../../lib/learning/feedback");
    await endConversation("conversation-1");
    expect(dailyFeedbacks).toHaveLength(1);
    expect(JSON.parse(String(dailyFeedbacks[0].fields.content_language_snapshots))).toHaveProperty("conversation-1");
    expect(awardXp).not.toHaveBeenCalled();
  });
});

vi.mock('../../lib/kokoro/cache', () => ({ warmCaptionedMessage: vi.fn(async () => undefined) }));
vi.mock('../../lib/learning/tutor-context', () => ({ getTutorContext: vi.fn(async () => ({})), formatTutorContext: () => '' }));
vi.mock('../../lib/learning/translation', () => ({ translateText: vi.fn(async (text: string) => ({ translation: text })) }));

it.each(['second-correction', 'assistant'])('retry recovers %s write failure after durable corrections', async failure => {
  vi.clearAllMocks();
  const rows: Record<string, TestRecord[]> = { messages: [], corrections: [] };
  const profile = await import('../../lib/learning/profile');
  vi.mocked(profile.getActiveLanguageProfile).mockResolvedValue({ id: 'profile-1', fields: { language_code: 'en', language_name: 'Inglês', level: 'B1' } } as never);
  getRecord.mockImplementation(async (_table, id) => ({ id, fields: { user_id: 'user-1', language_profile_id: 'profile-1', status: 'active', started_at: '2026-10-15T00:00:00Z' } }));
  listRecordsWhere.mockImplementation(async (table, field, value) => (rows[table] ?? []).filter(row => row.fields[field] === value));
  listRecordsWhereAll.mockResolvedValue([]);
  let injected = false;
  createRecord.mockImplementation(async (table, fields) => {
    const matches = failure === 'assistant' ? fields.role === 'assistant' : table === 'corrections' && fields.original_text === 'he eat';
    if (matches && !injected) { injected = true; throw new Error('injected adjacent failure'); }
    const row = { id: `${table}-${rows[table].length + 1}`, fields: { ...fields } };
    rows[table].push(row); return row;
  });
  createChatCompletion.mockResolvedValue({ content: JSON.stringify({ assistant_reply: 'Tell me about school.', words: [], corrections: [
    { original: 'I goes', corrected: 'I go', explanation: 'Use a forma correta.' },
    { original: 'he eat', corrected: 'he eats', explanation: 'Concorde com o sujeito.' },
  ] }), tokensUsed: 10 });
  const actual = await vi.importActual<typeof import('../../lib/learning/conversations')>('../../lib/learning/conversations');
  await expect(actual.sendConversationMessage('adjacent-conversation', 'I goes to school and he eat bread.', `audit-${failure}-request`)).rejects.toThrow('injected adjacent failure');
  expect(rows.messages.filter(row => row.fields.role === 'assistant')).toHaveLength(0);
  expect(rows.corrections).toHaveLength(failure === 'assistant' ? 2 : 1);
  await actual.sendConversationMessage('adjacent-conversation', 'I goes to school and he eat bread.', `audit-${failure}-request`);
  expect(rows.messages.map(row => row.fields.role)).toEqual(['user', 'assistant']);
  expect(rows.corrections).toHaveLength(2);
  expect(new Set(rows.corrections.map(row => row.fields.original_text)).size).toBe(2);
  // Session/profile mismatch on a retry must fail before any further write.
  vi.mocked(profile.getActiveLanguageProfile).mockResolvedValue({ id: 'profile-other', fields: { language_code: 'en' } } as never);
  const writes = createRecord.mock.calls.length;
  await expect(actual.sendConversationMessage('adjacent-conversation', 'I goes to school and he eat bread.', `audit-${failure}-request`)).rejects.toMatchObject({ status: 404 });
  expect(createRecord.mock.calls.length).toBe(writes);
  vi.mocked(profile.getSessionUser).mockResolvedValueOnce(null);
  await expect(actual.sendConversationMessage('adjacent-conversation', 'I goes to school and he eat bread.', `audit-${failure}-request`)).rejects.toMatchObject({ status: 404 });
  expect(createRecord.mock.calls.length).toBe(writes);
});

it('waits for every correction write to settle before exposing a retryable failure', async () => {
  vi.clearAllMocks();
  const rows: Record<string, TestRecord[]> = { messages: [], corrections: [] };
  const profile = await import('../../lib/learning/profile');
  vi.mocked(profile.getActiveLanguageProfile).mockResolvedValue({ id: 'profile-1', fields: { language_code: 'en', level: 'B1' } } as never);
  getRecord.mockImplementation(async (_table, id) => ({ id, fields: { user_id: 'user-1', language_profile_id: 'profile-1', status: 'active', started_at: '2026-10-15T00:00:00Z' } }));
  listRecordsWhere.mockImplementation(async (table, field, value) => (rows[table] ?? []).filter(row => row.fields[field] === value));
  let releaseFirst!: () => void;
  const delayedWrite = new Promise<void>(resolve => { releaseFirst = resolve; });
  let signalSecondFailed!: () => void;
  const secondFailed = new Promise<void>(resolve => { signalSecondFailed = resolve; });
  let failSecond = true;
  createRecord.mockImplementation(async (table, fields) => {
    if (table === 'corrections' && fields.original_text === 'I goes') await delayedWrite;
    if (table === 'corrections' && fields.original_text === 'he eat' && failSecond) {
      failSecond = false; signalSecondFailed(); throw new Error('fast second write failed');
    }
    const row = { id: `${table}-${rows[table].length + 1}`, fields: { ...fields } };
    rows[table].push(row); return row;
  });
  createChatCompletion.mockResolvedValue({ content: JSON.stringify({ assistant_reply: 'Tell me about school.', corrections: [
    { original: 'I goes', corrected: 'I go', explanation: 'Use a forma correta.' },
    { original: 'he eat', corrected: 'he eats', explanation: 'Concorde com o sujeito.' },
  ] }), tokensUsed: 10 });
  const actual = await vi.importActual<typeof import('../../lib/learning/conversations')>('../../lib/learning/conversations');
  let settled = false;
  const first = actual.sendConversationMessage('deferred-conversation', 'I goes to school and he eat bread.', 'audit-deferred-request');
  const observed = first.then(() => { settled = true; }, () => { settled = true; });
  await secondFailed;
  // Let the rejected create propagate through saveCorrections/turn/request.
  await new Promise(resolve => setTimeout(resolve, 0));
  try {
    expect(settled, 'request must retain ownership while its first correction is still in flight').toBe(false);
  } finally { releaseFirst(); await observed; }
  await expect(first).rejects.toThrow('fast second write failed');
  await actual.sendConversationMessage('deferred-conversation', 'I goes to school and he eat bread.', 'audit-deferred-request');
  expect(rows.corrections).toHaveLength(2);
  expect(rows.messages.map(row => row.fields.role)).toEqual(['user', 'assistant']);
});
