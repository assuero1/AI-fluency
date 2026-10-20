import { describe, expect, it, vi } from 'vitest';
import { createSupabaseTeableClient } from '@/lib/supabase/client';

describe('conversation XP RPC adapter', () => {
  it('sends only the conversation id and returns the transactional total', async () => {
    const rpc = vi.fn(async () => ({ data: 125, error: null }));
    const client = createSupabaseTeableClient({ rpc } as never);
    expect(await client.awardConversationXpOnce('conversation-id')).toBe(125);
    expect(rpc).toHaveBeenCalledWith('award_conversation_xp_once', { p_conversation_id: 'conversation-id' });
  });
  it('propagates RPC errors without legacy writes', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'transaction failed', code: '23514' } }));
    const client = createSupabaseTeableClient({ rpc } as never);
    await expect(client.awardConversationXpOnce('conversation-id')).rejects.toThrow('transaction failed');
  });
});
