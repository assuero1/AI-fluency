import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: mocks.ai }));
import { matchManualSense } from '@/lib/learning/manual-sense-match';
const input = { lemma: 'bank', translation: 'financial institution', nativeLanguageCode: 'en' as const, senses: [{ id: 'financial', fields: { translation: 'instituição financeira', translation_locale: 'pt-BR' as const } }] };
describe('manual sense identity across native languages', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it('keeps the existing ID for a translated meaning', async () => {
    mocks.ai.mockResolvedValue({ content: '{"sense_status":"known_sense","matchedSenseId":"financial"}' });
    expect(await matchManualSense(input as Parameters<typeof matchManualSense>[0])).toEqual({ kind: 'known', senseId: 'financial' });
  });
  it('rejects foreign IDs and failures instead of creating duplicate SRS', async () => {
    mocks.ai.mockResolvedValue({ content: '{"sense_status":"known_sense","matchedSenseId":"foreign"}' });
    await expect(matchManualSense(input as Parameters<typeof matchManualSense>[0])).rejects.toMatchObject({ code: 'sense_comparison_unavailable', status: 503 });
    mocks.ai.mockRejectedValue(new Error('offline'));
    await expect(matchManualSense(input as Parameters<typeof matchManualSense>[0])).rejects.toMatchObject({ status: 503 });
  });
  it('permits only a validated distinct meaning', async () => {
    mocks.ai.mockResolvedValue({ content: '{"sense_status":"new_sense","matchedSenseId":null}' });
    expect(await matchManualSense(input as Parameters<typeof matchManualSense>[0])).toEqual({ kind: 'new' });
  });
  it('leaves the original same-language manual flow independent of AI', async () => {
    expect(await matchManualSense({ ...input, nativeLanguageCode: 'pt-BR' } as Parameters<typeof matchManualSense>[0])).toBeNull();
    expect(mocks.ai).not.toHaveBeenCalled();
  });
});
