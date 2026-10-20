import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({
  create: vi.fn(), download: vi.fn(), cancel: vi.fn(), remove: vi.fn(), info: vi.fn(), cleanup: vi.fn(), move: vi.fn(),
  player: { addListener: vi.fn(), play: vi.fn(), pause: vi.fn(), destroy: vi.fn(), add: vi.fn(), seekTo: vi.fn(), playbackRate: 1 },
}));
vi.mock('expo-audio', () => ({ createAudioPlaylist: native.create }));
vi.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', readDirectoryAsync: async () => [], createDownloadResumable: (...args: unknown[]) => { native.download(...args); return { downloadAsync: () => Promise.resolve({ status: 200, headers: { 'Content-Type': 'audio/mpeg' } }), cancelAsync: native.cancel }; }, getInfoAsync: native.info, deleteAsync: native.cleanup, moveAsync: native.move }));
import { LocalSpeechPlaylist } from '../../mobile/src/audio/LocalSpeechPlaylist';
const part = { audioUrl: 'https://voice.example/private.wav', words: [], languageCode: 'en' };
beforeEach(() => {
  vi.clearAllMocks(); native.create.mockReturnValue(native.player);
  native.player.addListener.mockReturnValue({ remove: native.remove });
  native.info.mockResolvedValue({ exists: true, isDirectory: false, size: 1024 });
  native.cleanup.mockResolvedValue(undefined); native.cancel.mockResolvedValue(undefined);
  native.move.mockResolvedValue(undefined);
});
describe('authenticated native voice queue', () => {
  it('gives the Apple player an MP3 extension matching the downloaded content', async () => {
    const queue = new LocalSpeechPlaylist(vi.fn());
    await queue.start(part, 0, 1, 0);
    expect(native.create.mock.calls[0][0].sources[0].uri).toMatch(/\.mp3$/);
    expect(native.move).toHaveBeenCalledWith(expect.objectContaining({ to: expect.stringMatching(/\.mp3$/) }));
    await queue.dispose();
  });
  it('downloads with headers and gives native playback only a local URI', async () => {
    const queue = new LocalSpeechPlaylist(vi.fn());
    await queue.start(part, 0, 1, 0, { Authorization: 'Bearer test-token' });
    expect(native.download.mock.calls[0][2]).toEqual({ headers: { Authorization: 'Bearer test-token' } });
    expect(native.create.mock.calls[0][0].sources[0].uri).toMatch(/^file:\/\/\/cache\/talkito-voice-/);
    expect(JSON.stringify(native.create.mock.calls)).not.toContain('test-token');
    await queue.dispose();
    expect(native.player.destroy).toHaveBeenCalledOnce();
    expect(native.cleanup).toHaveBeenCalled();
  });
  it('reuses the prepared first sentence and disposes only once under concurrent cleanup', async () => {
    const queue = new LocalSpeechPlaylist(vi.fn());
    await queue.prepare(part, 0, { Authorization: 'Bearer test-token' });
    expect(native.create).not.toHaveBeenCalled();
    await queue.start(part, 0, 1, 0, { Authorization: 'Bearer test-token' });
    expect(native.download).toHaveBeenCalledOnce();
    await Promise.all([queue.dispose(), queue.dispose()]);
    expect(native.player.destroy).toHaveBeenCalledOnce();
    expect(native.cleanup).toHaveBeenCalledOnce();
  });
  it('recognizes a stopped native tail even when the installed client omits didJustFinish', async () => {
    const onStatus = vi.fn(); const queue = new LocalSpeechPlaylist(onStatus);
    await queue.start(part, 0, 1, 0);
    const callback = native.player.addListener.mock.calls[0][1];
    callback({ currentIndex: 0, currentTime: 0.3, duration: 1, playing: true, isLoaded: true, isBuffering: false, didJustFinish: false });
    callback({ currentIndex: 0, currentTime: 1, duration: 1, playing: false, isLoaded: true, isBuffering: false, didJustFinish: false });
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ didJustFinish: true, sentenceIndex: 0 }));
    await queue.dispose();
  });
  it('does not mistake a user pause at the end for automatic completion', async () => {
    const onStatus = vi.fn(); const queue = new LocalSpeechPlaylist(onStatus);
    await queue.start(part, 0, 1, 0);
    const callback = native.player.addListener.mock.calls[0][1];
    callback({ currentIndex: 0, currentTime: 0.3, duration: 1, playing: true, isLoaded: true, isBuffering: false, didJustFinish: false });
    queue.pause();
    callback({ currentIndex: 0, currentTime: 1, duration: 1, playing: false, isLoaded: true, isBuffering: false, didJustFinish: false });
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ didJustFinish: false }));
    await queue.dispose();
  });
  it('appends the next sentence without creating another native player', async () => {
    const onStatus = vi.fn(); const queue = new LocalSpeechPlaylist(onStatus);
    await queue.start(part, 4, 0.8, 0);
    await queue.enqueue({ ...part, audioUrl: 'https://voice.example/next.wav' }, 5);
    await queue.enqueue(part, 5);
    expect(native.create).toHaveBeenCalledOnce(); expect(native.player.add).toHaveBeenCalledOnce();
    native.player.addListener.mock.calls[0][1]({ currentIndex: 1, currentTime: 0.1 });
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ sentenceIndex: 5 }));
    await queue.dispose();
  });
  it('rejects oversized files before exposing them to the player', async () => {
    native.info.mockResolvedValue({ exists: true, isDirectory: false, size: 9 * 1024 * 1024 });
    const queue = new LocalSpeechPlaylist(vi.fn());
    await expect(queue.start(part, 0, 1, 0)).rejects.toThrow('Limite');
    expect(native.create).not.toHaveBeenCalled(); expect(native.cleanup).toHaveBeenCalled();
    await queue.dispose();
  });
  it('ignores callbacks and refuses new downloads after disposal', async () => {
    const onStatus = vi.fn(); const queue = new LocalSpeechPlaylist(onStatus);
    await queue.start(part, 0, 1, 0); const callback = native.player.addListener.mock.calls[0][1];
    await queue.dispose(); callback({ currentIndex: 0, playing: true });
    expect(onStatus).not.toHaveBeenCalled();
    await expect(queue.prepare(part, 1)).rejects.toThrow('cancelada');
  });
});
