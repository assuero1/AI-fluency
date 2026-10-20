import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_AUDIO_RATE, normalizeAudioRate, type AudioRate } from '@talkito/contracts';

export type PlaybackRate = AudioRate;
export type AudioStatusName = 'loading' | 'playing' | 'buffering' | 'paused' | 'ended';
export type PlaybackRateScope = { userId: string; profileId: string };

const RATE_STORAGE_PREFIX = 'talkito:audio-rate:v1';
type PlaybackRateEntry = {
  rate: PlaybackRate;
  revision: number;
  hydrated: boolean;
  load?: Promise<PlaybackRate>;
};

const rateEntries = new Map<string, PlaybackRateEntry>();
const rateListeners = new Map<string, Set<() => void>>();

export function audioStatusFromNative(status: { isLoaded: boolean; isBuffering: boolean; playing: boolean; didJustFinish: boolean }): AudioStatusName {
  if (status.didJustFinish) return 'ended';
  if (status.playing) return status.isBuffering ? 'buffering' : 'playing';
  if (status.isBuffering || !status.isLoaded) return 'loading';
  return 'paused';
}

export function clampAudioPosition(position: number, duration: number) {
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const safePosition = Number.isFinite(position) ? position : 0;
  return Math.min(safeDuration, Math.max(0, safePosition));
}

export function audioProgress(currentTime: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return clampAudioPosition(currentTime, duration) / duration;
}

export function normalizePlaybackRate(rate: number): PlaybackRate {
  return normalizeAudioRate(rate);
}

export async function loadPlaybackRate(scope?: PlaybackRateScope | null): Promise<PlaybackRate> {
  const key = rateStorageKey(scope);
  const entry = playbackRateEntry(key);
  if (entry.hydrated) return entry.rate;
  if (entry.load) return entry.load;
  const revisionAtStart = entry.revision;
  let pending!: Promise<PlaybackRate>;
  pending = (async () => {
    try {
      const stored = normalizeAudioRate(Number(await AsyncStorage.getItem(key)));
      if (rateEntries.get(key) !== entry) return rateEntries.get(key)?.rate ?? DEFAULT_AUDIO_RATE;
      entry.hydrated = true;
      if (entry.revision === revisionAtStart && entry.rate !== stored) {
        entry.rate = stored;
        notifyPlaybackRate(key);
      }
      return entry.rate;
    } catch {
      if (rateEntries.get(key) === entry) entry.hydrated = true;
      return rateEntries.get(key)?.rate ?? DEFAULT_AUDIO_RATE;
    } finally {
      if (rateEntries.get(key) === entry && entry.load === pending) entry.load = undefined;
    }
  })();
  entry.load = pending;
  return pending;
}

export async function savePlaybackRate(rate: number, scope?: PlaybackRateScope | null): Promise<PlaybackRate> {
  const value = normalizeAudioRate(rate);
  const key = rateStorageKey(scope);
  const entry = playbackRateEntry(key);
  entry.revision += 1;
  entry.hydrated = true;
  const changed = entry.rate !== value;
  entry.rate = value;
  if (changed) notifyPlaybackRate(key);
  await AsyncStorage.setItem(key, String(value));
  return value;
}

export function getPlaybackRateSnapshot(scope?: PlaybackRateScope | null): PlaybackRate {
  return rateEntries.get(rateStorageKey(scope))?.rate ?? DEFAULT_AUDIO_RATE;
}

export function subscribePlaybackRate(scope: PlaybackRateScope | null | undefined, listener: () => void) {
  const key = rateStorageKey(scope);
  const listeners = rateListeners.get(key) ?? new Set<() => void>();
  listeners.add(listener);
  rateListeners.set(key, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) rateListeners.delete(key);
  };
}

export async function clearStoredPlaybackRate(scope?: PlaybackRateScope | null) {
  const key = rateStorageKey(scope);
  rateEntries.delete(key);
  notifyPlaybackRate(key);
  await AsyncStorage.removeItem(key);
}

export function clearPlaybackRateMemory(userId?: string) {
  if (!userId) {
    const keys = new Set([...rateEntries.keys(), ...rateListeners.keys()]);
    rateEntries.clear();
    for (const key of keys) notifyPlaybackRate(key);
    return;
  }
  const prefix = `${RATE_STORAGE_PREFIX}:${encodeURIComponent(userId)}:`;
  const keys = new Set([...rateEntries.keys(), ...rateListeners.keys()]);
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    rateEntries.delete(key);
    notifyPlaybackRate(key);
  }
}

export function shouldPlayCosmeticAudio(input: { recognitionActive: boolean; status: string; ownerId?: string }) {
  if (input.recognitionActive) return false;
  if (!input.ownerId || input.ownerId === 'gamification') return input.status === 'idle' || input.status === 'ended' || input.status === 'error';
  return !['loading', 'playing', 'buffering', 'paused'].includes(input.status);
}

function rateStorageKey(scope?: PlaybackRateScope | null) {
  return scope ? `${RATE_STORAGE_PREFIX}:${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.profileId)}` : RATE_STORAGE_PREFIX;
}

function playbackRateEntry(key: string) {
  const existing = rateEntries.get(key);
  if (existing) return existing;
  const created: PlaybackRateEntry = { rate: DEFAULT_AUDIO_RATE, revision: 0, hydrated: false };
  rateEntries.set(key, created);
  return created;
}

function notifyPlaybackRate(key: string) {
  for (const listener of rateListeners.get(key) ?? []) listener();
}
