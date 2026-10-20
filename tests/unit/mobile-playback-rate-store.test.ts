import { beforeEach, describe, expect, it, vi } from 'vitest';

let resolveRead!: (value: string | null) => void;
const storage = vi.hoisted(() => ({
  getItem: vi.fn((key: string) => { void key; return Promise.resolve<string | null>(null); }),
  setItem: vi.fn(async () => undefined),
  removeItem: vi.fn(async () => undefined),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));

import {
  clearPlaybackRateMemory,
  getPlaybackRateSnapshot,
  loadPlaybackRate,
  savePlaybackRate,
  subscribePlaybackRate,
} from '../../mobile/src/audio/audio-state';

const english = { userId: 'user-a', profileId: 'profile-en' };
const spanish = { userId: 'user-a', profileId: 'profile-es' };

describe('observable playback rate preference', () => {
  beforeEach(() => {
    clearPlaybackRateMemory();
    vi.clearAllMocks();
    storage.getItem.mockResolvedValue(null);
  });

  it('keeps a user choice authoritative when an older AsyncStorage read resolves and synchronizes two consumers', async () => {
    storage.getItem.mockImplementationOnce(() => new Promise<string | null>((resolve) => { resolveRead = resolve; }));
    const firstConsumer = vi.fn();
    const secondConsumer = vi.fn();
    const unsubscribeFirst = subscribePlaybackRate(english, firstConsumer);
    const unsubscribeSecond = subscribePlaybackRate(english, secondConsumer);

    const pendingLoad = loadPlaybackRate(english);
    await savePlaybackRate(1, english);
    expect(getPlaybackRateSnapshot(english)).toBe(1);
    expect(firstConsumer).toHaveBeenCalledOnce();
    expect(secondConsumer).toHaveBeenCalledOnce();

    resolveRead('0.75');
    await expect(pendingLoad).resolves.toBe(1);
    expect(getPlaybackRateSnapshot(english)).toBe(1);
    expect(firstConsumer).toHaveBeenCalledOnce();
    expect(secondConsumer).toHaveBeenCalledOnce();
    unsubscribeFirst();
    unsubscribeSecond();
  });

  it('shares one hydration across consumers and restores isolated profile values after remount', async () => {
    storage.getItem.mockResolvedValueOnce('0.75');
    const first = loadPlaybackRate(english);
    const second = loadPlaybackRate(english);
    await expect(Promise.all([first, second])).resolves.toEqual([0.75, 0.75]);
    expect(storage.getItem).toHaveBeenCalledOnce();

    await savePlaybackRate(1, spanish);
    clearPlaybackRateMemory('user-a');
    storage.getItem.mockImplementation(async (key: string) => key.includes('profile-es') ? '1' : '0.75');
    await expect(loadPlaybackRate(english)).resolves.toBe(0.75);
    await expect(loadPlaybackRate(spanish)).resolves.toBe(1);
    expect(getPlaybackRateSnapshot(english)).toBe(0.75);
    expect(getPlaybackRateSnapshot(spanish)).toBe(1);
  });
});
