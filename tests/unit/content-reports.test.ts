import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getSessionUser: vi.fn(), getRecord: vi.fn(), createEvent: vi.fn() }));
vi.mock('@/lib/learning/profile', () => ({ getSessionUser: mocks.getSessionUser, UnauthenticatedError: class extends Error {} }));
vi.mock('@/lib/learning/access', () => ({ LearningStateError: class extends Error { constructor(message: string, public status: number) { super(message); } } }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => mocks }));
import { reportAiContent } from '@/lib/learning/content-reports';
beforeEach(() => { vi.clearAllMocks(); mocks.getSessionUser.mockResolvedValue({ id: 'user-one' }); mocks.getRecord.mockResolvedValue({ id: 'message-one', fields: { user_id: 'user-one', conversation_id: 'conversation-one', role: 'assistant', text: 'Example' } }); });
describe('AI response reports', () => {
  it('persists an owned AI response for review', async () => {
    await expect(reportAiContent('message-one', 'violence')).resolves.toEqual({ ok: true });
    expect(mocks.createEvent).toHaveBeenCalledWith('user-one', 'ai_content_reported', expect.objectContaining({ message_id: 'message-one', reason: 'violence', status: 'pending' }));
  });
  it('rejects another user’s message without storing its contents', async () => {
    mocks.getRecord.mockResolvedValue({ fields: { user_id: 'other', role: 'assistant' } });
    await expect(reportAiContent('message-one', 'other')).rejects.toMatchObject({ status: 404 });
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });
  it('rejects invalid reasons and unauthenticated requests', async () => {
    await expect(reportAiContent('message-one', 'invalid')).rejects.toMatchObject({ status: 400 });
    mocks.getSessionUser.mockResolvedValue(null);
    await expect(reportAiContent('message-one', 'other')).rejects.toThrow();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });
});
