import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({
  download: vi.fn(), remove: vi.fn(), create: vi.fn(), fallback: vi.fn(),
  player: { addListener: vi.fn(() => ({ remove: vi.fn() })), play: vi.fn(), pause: vi.fn(), destroy: vi.fn(), add: vi.fn(), seekTo: vi.fn(), playbackRate: 1 },
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('expo-audio', () => ({
  createAudioPlaylist: native.create, createAudioPlayer: native.fallback,
  setAudioModeAsync: async () => undefined, clearAllPreloadedSources: async () => undefined,
  clearPreloadedSource: async () => undefined, getPreloadedSources: async () => [], preload: async () => undefined,
}));
vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/', readDirectoryAsync: async () => [],
  createDownloadResumable: (...args: unknown[]) => { native.download(...args); return { downloadAsync: async () => ({ status: 200, headers: { 'Content-Type': 'audio/wav' } }), cancelAsync: async () => undefined }; },
  moveAsync: async () => undefined,
  getInfoAsync: async () => ({ exists: true, isDirectory: false, size: 512 }), deleteAsync: native.remove,
}));
import { audioCoordinator, createSegmentedAudioAdapter } from '../../mobile/src/audio/AudioCoordinator';
const part = { audioUrl: 'https://voice.example/one.wav', words: [] };
beforeEach(() => {
  vi.clearAllMocks();
  native.create.mockReturnValue(native.player);
  native.fallback.mockReturnValue({ addListener: () => ({ remove: vi.fn() }), play: vi.fn(), pause: vi.fn(), release: vi.fn(), setPlaybackRate: vi.fn(), seekTo: vi.fn() });
});
afterEach(async () => { await audioCoordinator.stop(); await audioCoordinator.clearPreloads(); });
it('hands a prepared authenticated file to the playing queue without another download', async () => {
  const adapter = createSegmentedAudioAdapter(async () => ({ Authorization: 'Bearer test-only' }));
  const signal = new AbortController().signal;
  await adapter.preload!(part, { ownerId: 'handoff', signal });
  expect(native.download).toHaveBeenCalledOnce();
  expect(native.create).not.toHaveBeenCalled();
  await adapter.play(part, { ownerId: 'handoff', signal, sentenceIndex: 0, playbackId: 1, rate: 1, startTime: 0 });
  expect(native.download).toHaveBeenCalledOnce();
  expect(native.create).toHaveBeenCalledOnce();
  expect(native.fallback).not.toHaveBeenCalled();
  await adapter.clearPreload!('handoff');
  expect(native.player.destroy).not.toHaveBeenCalled();
  await adapter.stop('handoff');
  expect(native.player.destroy).toHaveBeenCalledOnce();
  expect(native.remove).toHaveBeenCalled();
});
it('uses the authenticated conventional player when native queue setup fails', async () => {
  native.create.mockImplementation(() => { throw new Error('unsupported native client'); });
  const adapter = createSegmentedAudioAdapter(async () => ({ Authorization: 'Bearer test-only' }));
  const result = await adapter.play(part, { ownerId: 'fallback', signal: new AbortController().signal, sentenceIndex: 0, playbackId: 1, rate: 1, startTime: 0 });
  expect(result).toBe(true);
  expect(native.fallback).toHaveBeenCalledWith({ uri: part.audioUrl, headers: { Authorization: 'Bearer test-only' } }, expect.anything());
  expect(native.remove).toHaveBeenCalled();
});
