import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ context: vi.fn(), policy: vi.fn() }));
vi.mock('@/lib/learning/conversations', () => ({ getConversationWithTutorStart: mocks.context }));
vi.mock('@/lib/learning/conversation-vocabulary-policy', () => ({ conversationVocabularyPolicy: mocks.policy }));
vi.mock('@/lib/api/responses', () => ({ jsonOk: (value: unknown) => Response.json(value), handleApiError: () => Response.json({ok:false},{status:503}) }));
import { GET } from '@/app/api/mobile/chat/route';
beforeEach(() => vi.clearAllMocks());
it('exposes persisted vocabulary policy in the actual native chat payload', async () => {
  const context = { conversation: { id: 'owned' } };
  mocks.context.mockResolvedValue(context); mocks.policy.mockResolvedValue('word-count-new-only-v1');
  const result = await (await GET(new Request('https://test/api/mobile/chat?conversationId=owned'))).json();
  expect(result.vocabularyPolicy).toBe('word-count-new-only-v1');
  expect(result.context).toEqual(context); expect(mocks.policy).toHaveBeenCalledWith(context.conversation);
});
it('keeps empty chat legacy without reading a missing conversation', async () => {
  mocks.context.mockResolvedValue(null);
  expect((await (await GET(new Request('https://test/api/mobile/chat'))).json()).context).toBeNull();
  expect(mocks.policy).not.toHaveBeenCalled();
});
