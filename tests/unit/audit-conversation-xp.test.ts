import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ awardConversationXpOnce: vi.fn(), listRecordsWhereAll: vi.fn(), updateRecord: vi.fn(), createEvent: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => mocks }));
import { awardXp } from '@/lib/learning/xp';

beforeEach(() => { vi.resetAllMocks(); });
describe('AUD-010 durable conversation XP', () => {
  it('delegates the reward to the mandatory atomic RPC without read/write fallback', async () => {
    mocks.awardConversationXpOnce.mockResolvedValue(75);
    expect(await awardXp('user', 25, 'conversation', 'conversation:conversation-id')).toBe(75);
    expect(mocks.awardConversationXpOnce).toHaveBeenCalledWith('conversation-id');
    expect(mocks.listRecordsWhereAll).not.toHaveBeenCalled();
    expect(mocks.updateRecord).not.toHaveBeenCalled();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });
  it('does not pass a caller-controlled reward amount to the RPC', async () => {
    mocks.awardConversationXpOnce.mockResolvedValue(25);
    expect(await awardXp('user', 999, 'conversation', 'conversation:conversation-id')).toBe(25);
    expect(mocks.awardConversationXpOnce).toHaveBeenCalledExactlyOnceWith('conversation-id');
  });
  it('preserves the existing path for other reward reasons', async () => {
    mocks.listRecordsWhereAll.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'user', fields: { xp_total: 50 } }]);
    expect(await awardXp('user', 15, 'flashcards', 'flashcards:session-id')).toBe(65);
    expect(mocks.awardConversationXpOnce).not.toHaveBeenCalled();
    expect(mocks.updateRecord).toHaveBeenCalledWith('users', 'user', { xp_total: 65 });
    expect(mocks.createEvent).toHaveBeenCalledWith('user', 'xp_awarded', { amount: 15, reason: 'flashcards', key: 'flashcards:session-id' });
  });
  it('returns zero for an already paid reward', async () => {
    mocks.awardConversationXpOnce.mockResolvedValue(0);
    expect(await awardXp('user', 25, 'conversation', 'conversation:conversation-id')).toBe(0);
  });
  it('propagates RPC failure so the completion stays recoverable', async () => {
    mocks.awardConversationXpOnce.mockRejectedValue(new Error('transaction failed'));
    await expect(awardXp('user', 25, 'conversation', 'conversation:conversation-id')).rejects.toThrow('transaction failed');
    expect(mocks.updateRecord).not.toHaveBeenCalled();
  });
});
