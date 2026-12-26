import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ record: vi.fn(), end: vi.fn(), warm: vi.fn() }));
vi.mock('@/lib/learning/vocabulary-selection', () => ({ recordKnownVocabularyUsage: mocks.record }));
vi.mock('@/lib/learning/feedback', () => ({ endConversation: mocks.end }));
vi.mock('@/lib/learning/new-words', () => ({ warmNewWordsInventory: mocks.warm }));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/lib/api/responses', () => ({
  jsonOk: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  handleApiError: () => Response.json({ ok: false }, { status: 503 })
}));
import { POST } from '@/app/api/conversations/[conversationId]/end/route';
const send = (model: string = 'surface-v1', completionMode: string = 'legacy') => POST(new Request('https://test/api/end', {
  method: 'POST', body: JSON.stringify({ vocabularyModel: model, completionMode })
}), { params: Promise.resolve({ conversationId: 'synthetic' }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.record.mockResolvedValue(undefined);
  mocks.end.mockImplementation(async (_id: string, options: { beforeCompletion: () => Promise<unknown> }) => {
    await options.beforeCompletion();
    return { conversation: { fields: { language_profile_id: 'profile' } } };
  });
});

it('does not complete the conversation if durable surface reinforcement fails', async () => {
  mocks.record.mockRejectedValue(new Error('analysis unavailable'));
  expect((await send()).status).toBe(503);
  expect(mocks.end).toHaveBeenCalledTimes(1);
});

it('confirms reinforcement before completing; rejects unknown modes before any write', async () => {
  expect((await send()).status).toBe(201);
  expect(mocks.record).toHaveBeenCalledWith('synthetic', { vocabularyModel: 'surface-v1' });
  expect(mocks.end).toHaveBeenCalledWith('synthetic', expect.objectContaining({ beforeCompletion: expect.any(Function) }));
  vi.clearAllMocks();
  expect((await send('unknown')).status).toBe(400);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.end).not.toHaveBeenCalled();
});

it('does not warm unused legacy lesson stock after hybrid counting', async () => {
  mocks.record.mockResolvedValue({ vocabularyPolicy: 'word-count-new-only-v1' });
  expect((await send()).status).toBe(201);
  const { after } = await import('next/server');
  expect(after).not.toHaveBeenCalled();
});
