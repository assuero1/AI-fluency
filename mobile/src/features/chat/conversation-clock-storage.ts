import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ConversationClockSnapshot } from './conversation-clock';

const CLOCK_PREFIX = '@talkito/conversation-clock/';

export type ConversationClockStorage = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;

type StoredConversationClock = ConversationClockSnapshot & {
  startedAt: string;
};

function storageKey(conversationId: string) {
  return `${CLOCK_PREFIX}${conversationId}`;
}

export async function loadConversationClock(
  conversationId: string,
  startedAt: string,
  storage: ConversationClockStorage = AsyncStorage,
): Promise<ConversationClockSnapshot | null> {
  const key = storageKey(conversationId);
  const value = await storage.getItem(key);
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<StoredConversationClock>;
    if (parsed.startedAt !== startedAt) {
      await storage.removeItem(key);
      return null;
    }
    if (!Number.isFinite(parsed.accumulatedPausedMs) || Number(parsed.accumulatedPausedMs) < 0) return null;
    if (parsed.pausedAt !== null && (!Number.isFinite(parsed.pausedAt) || Number(parsed.pausedAt) < 0)) return null;
    return {
      accumulatedPausedMs: Number(parsed.accumulatedPausedMs),
      // Legacy running snapshots have no checkpoint. Their offline interval
      // cannot be recovered safely; do not credit unobserved time on restart.
      pausedAt: parsed.pausedAt === null
        ? Date.parse(startedAt) + Number(parsed.accumulatedPausedMs)
        : Number(parsed.pausedAt),
    };
  } catch {
    return null;
  }
}

export function saveConversationClock(
  conversationId: string,
  startedAt: string,
  snapshot: ConversationClockSnapshot,
  storage: ConversationClockStorage = AsyncStorage,
  now = Date.now(),
) {
  // Persist a paused checkpoint even while the in-memory clock is running.
  // If the process dies without an AppState event, a future mount excludes
  // the time since this checkpoint instead of assuming the app stayed open.
  const record: StoredConversationClock = { startedAt, ...snapshot, pausedAt: snapshot.pausedAt ?? now };
  return storage.setItem(storageKey(conversationId), JSON.stringify(record));
}

export function clearConversationClock(conversationId: string, storage: ConversationClockStorage = AsyncStorage) {
  return storage.removeItem(storageKey(conversationId));
}
