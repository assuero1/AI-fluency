import { afterEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ request: vi.fn(), preload: vi.fn() }));
vi.mock('../../mobile/src/api/speech', () => ({ requestCaptionedSpeech: mocks.request }));
vi.mock('../../mobile/src/audio/AudioCoordinator', () => ({ createSegmentedAudioAdapter: () => ({ preload: mocks.preload }) }));
vi.mock('../../mobile/src/auth/client', () => ({ getSupabaseClient: vi.fn() }));
import { prepareMessageAudio } from '../../mobile/src/audio/prepare-message-audio';
const input = () => ({ id: 'reply', text: 'Hello. How are you?', languageCode: 'en', scope: { userId: 'u', profileId: 'p' }, signal: new AbortController().signal });
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });
describe('bounded voice preparation before showing a reply', () => {
  it('prepares just the first sentence and keeps the message owner for reuse', async () => {
    mocks.request.mockResolvedValue({ audioUrl: '/audio.wav', words: [] }); mocks.preload.mockResolvedValue(undefined);
    expect(await prepareMessageAudio(input())).toBe(true);
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(mocks.request.mock.calls[0][0]).toMatchObject({ text: 'Hello.', scope: { userId: 'u', profileId: 'p' } });
    expect(mocks.preload.mock.calls[0][1].ownerId).toBe('message-audio:reply');
  });
  it('releases text after the deadline even if the voice request never settles', async () => {
    vi.useFakeTimers(); mocks.request.mockImplementation(() => new Promise(() => {}));
    const result = prepareMessageAudio({ ...input(), budgetMs: 900 });
    await vi.advanceTimersByTimeAsync(900);
    expect(await result).toBe(false);
    expect(mocks.request.mock.calls[0][0].signal.aborted).toBe(true);
    expect(mocks.preload).not.toHaveBeenCalled();
  });
  it('falls back to text on a voice failure without failing the sent message', async () => {
    mocks.request.mockRejectedValue(new Error('offline'));
    expect(await prepareMessageAudio(input())).toBe(false);
  });
});
