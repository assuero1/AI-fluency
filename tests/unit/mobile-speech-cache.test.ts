import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageValues = vi.hoisted(() => new Map<string, string>());
const storage = vi.hoisted(() => ({
  getItem: vi.fn(async (key: string) => storageValues.get(key) ?? null),
  setItem: vi.fn(async (key: string, value: string) => { storageValues.set(key, value); }),
  removeItem: vi.fn(async (key: string) => { storageValues.delete(key); }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));

import { AUDIO_RATES, DEFAULT_AUDIO_RATE } from '@talkito/contracts';
import { shouldPlayCosmeticAudio } from '../../mobile/src/audio/audio-state';
import { clearPlaybackRateMemory, clearStoredPlaybackRate, loadPlaybackRate, savePlaybackRate } from '../../mobile/src/audio/audio-state';
import { SpeechCache } from '../../mobile/src/audio/SpeechCache';
import { createPlaybackMetrics } from '../../mobile/src/audio/playback-metrics';

const scope = { userId: 'user-a', profileId: 'profile-en' };
const key = { scope, languageCode: 'en', voice: 'default', format: 'mp3', text: '  Hello   world  ' };

describe('SpeechCache', () => {
  it('deduplicates two normalized in-flight requests without putting tokens in the key', async () => {
    const cache = new SpeechCache<string>({ maxEntries: 3 });
    let resolve!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((done) => { resolve = done; }));
    const first = cache.getOrCreate(key, loader);
    const second = cache.getOrCreate({ ...key, text: 'Hello world' }, loader);
    resolve('/audio.mp3');

    await expect(Promise.all([first, second])).resolves.toEqual(['/audio.mp3', '/audio.mp3']);
    expect(loader).toHaveBeenCalledOnce();
    expect(cache.debugKeys().join('\n')).not.toMatch(/token|bearer|hello world/i);
  });

  it('limits entries and invalidates only the requested scope or changed configuration', async () => {
    const cache = new SpeechCache<string>({ maxEntries: 2 });
    await cache.getOrCreate(key, async () => 'a');
    await cache.getOrCreate({ ...key, text: 'Second' }, async () => 'b');
    await cache.getOrCreate({ ...key, text: 'Third' }, async () => 'c');
    expect(cache.size).toBe(2);

    cache.invalidateScope(scope);
    expect(cache.size).toBe(0);
    await cache.getOrCreate({ ...key, voice: 'voice-a' }, async () => 'voice-a');
    cache.invalidateConfiguration({ voice: 'voice-b', format: 'mp3' });
    expect(cache.size).toBe(0);
  });

  it('evicts failed speculative work so a tap can retry', async () => {
    const cache = new SpeechCache<string>({ maxEntries: 2 });
    const loader = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('ok');
    await expect(cache.getOrCreate(key, loader)).rejects.toThrow('offline');
    await expect(cache.getOrCreate(key, loader)).resolves.toBe('ok');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('keeps shared work alive for remaining waiters and cancels it when the last waiter leaves', async () => {
    const cache = new SpeechCache<string>({ maxEntries: 2 });
    const shared = new AbortController();
    const loader = vi.fn((signal: AbortSignal) => new Promise<string>((resolve, reject) => {
      shared.signal.addEventListener('abort', () => resolve('shared-result'), { once: true });
      signal.addEventListener('abort', () => reject(new Error('underlying cancelled')), { once: true });
    }));
    const firstWaiter = new AbortController();
    const secondWaiter = new AbortController();
    const first = cache.getOrCreate(key, loader, firstWaiter.signal);
    const second = cache.getOrCreate(key, loader, secondWaiter.signal);

    firstWaiter.abort();
    await expect(first).rejects.toThrow(/cancel/i);
    expect(loader.mock.calls[0]?.[0].aborted).toBe(false);

    shared.abort();
    await expect(second).resolves.toBe('shared-result');
    expect(loader).toHaveBeenCalledOnce();

    const onlyWaiter = new AbortController();
    const cancelled = cache.getOrCreate({ ...key, text: 'Only waiter' }, loader, onlyWaiter.signal);
    onlyWaiter.abort();
    await expect(cancelled).rejects.toThrow(/cancel/i);
    expect(loader.mock.calls[1]?.[0].aborted).toBe(true);
  });
});

describe('audio policy and persistence', () => {
  beforeEach(() => { storageValues.clear(); vi.clearAllMocks(); });

  it('defaults to 0.85, persists a supported speed and clears only the scoped value', async () => {
    expect(await loadPlaybackRate(scope)).toBe(DEFAULT_AUDIO_RATE);
    await savePlaybackRate(0.75, scope);
    expect(await loadPlaybackRate(scope)).toBe(0.75);
    await clearStoredPlaybackRate(scope);
    expect(await loadPlaybackRate(scope)).toBe(DEFAULT_AUDIO_RATE);
  });

  it('persists all supported rates across remount/logout memory cleanup and isolates profiles', async () => {
    const otherProfile = { userId: scope.userId, profileId: 'profile-es' };
    for (const rate of AUDIO_RATES) {
      await savePlaybackRate(rate, scope);
      clearPlaybackRateMemory(scope.userId);
      expect(await loadPlaybackRate(scope)).toBe(rate);
    }
    expect(await loadPlaybackRate(otherProfile)).toBe(DEFAULT_AUDIO_RATE);

    await savePlaybackRate(0.75, otherProfile);
    clearPlaybackRateMemory(scope.userId);
    expect(await loadPlaybackRate(scope)).toBe(1);
    expect(await loadPlaybackRate(otherProfile)).toBe(0.75);
  });

  it('records first-playing separately from unmeasured acoustic first sound', () => {
    let now = 100;
    const metrics = createPlaybackMetrics(() => now);
    metrics.begin('message', 0);
    now = 142.5;
    expect(metrics.markFirstPlaying()).toEqual({ ownerId: 'message', sentenceIndex: 0, firstPlayingMs: 42.5, acousticFirstSound: 'not_measured' });
    expect(metrics.markFirstPlaying()).toBeNull();
  });

  it('suppresses cosmetic effects while speech or recognition owns audio', () => {
    expect(shouldPlayCosmeticAudio({ recognitionActive: false, status: 'idle', ownerId: undefined })).toBe(true);
    expect(shouldPlayCosmeticAudio({ recognitionActive: false, status: 'playing', ownerId: 'message:1' })).toBe(false);
    expect(shouldPlayCosmeticAudio({ recognitionActive: true, status: 'idle', ownerId: undefined })).toBe(false);
  });
});
