import { computeActiveElapsedSeconds } from '@talkito/contracts';

export type ConversationClockSnapshot = {
  accumulatedPausedMs: number;
  pausedAt: number | null;
};

/**
 * A conversation only accumulates time while its screen is visible in the
 * foreground. AppState also covers Android screen locking and switching apps.
 */
export function isConversationTimerActive(appState: string | null | undefined, isScreenFocused: boolean) {
  return appState === 'active' && isScreenFocused;
}

/** Time spent creating the conversation and waiting for the first reply is not chat time. */
export function initialConversationClockSnapshot(startedAt: string, now = Date.now()): ConversationClockSnapshot {
  const startedMs = Date.parse(startedAt);
  return {
    accumulatedPausedMs: 0,
    pausedAt: Number.isFinite(startedMs) ? Math.min(startedMs, now) : now,
  };
}

export function createConversationClock(initialNow = Date.now()) {
  let accumulatedPausedMs = 0;
  let pausedAt: number | null = null;
  let lastTransitionAt = finiteTime(initialNow, Date.now());

  return {
    pause(now = Date.now()) {
      const at = Math.max(lastTransitionAt, finiteTime(now, lastTransitionAt));
      lastTransitionAt = at;
      if (pausedAt === null) pausedAt = at;
    },
    resume(now = Date.now()) {
      const at = Math.max(lastTransitionAt, finiteTime(now, lastTransitionAt));
      lastTransitionAt = at;
      if (pausedAt !== null) {
        accumulatedPausedMs += at - pausedAt;
        pausedAt = null;
      }
    },
    pausedMs(now = Date.now()) {
      const at = Math.max(lastTransitionAt, finiteTime(now, lastTransitionAt));
      return accumulatedPausedMs + (pausedAt === null ? 0 : at - pausedAt);
    },
    elapsedSeconds(startedAt: string, now = Date.now()) {
      return computeActiveElapsedSeconds(startedAt, this.pausedMs(now), now);
    },
    recoverAfterTimerSuspension(lastObservedAt: number, isActive: boolean, now = Date.now()) {
      if (now - lastObservedAt <= 15_000) return;
      this.pause(lastObservedAt);
      if (isActive) this.resume(now);
    },
    snapshot(): ConversationClockSnapshot {
      return { accumulatedPausedMs, pausedAt };
    },
    restore(snapshot: ConversationClockSnapshot, now = Date.now()) {
      const at = finiteTime(now, Date.now());
      accumulatedPausedMs = nonNegativeTime(snapshot.accumulatedPausedMs);
      pausedAt = snapshot.pausedAt === null ? null : Math.min(at, nonNegativeTime(snapshot.pausedAt));
      lastTransitionAt = pausedAt === null ? at : pausedAt;
    },
    reset(now = Date.now()) {
      accumulatedPausedMs = 0;
      pausedAt = null;
      lastTransitionAt = finiteTime(now, Date.now());
    },
  };
}

export function formatConversationTime(seconds: number) {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return hours
    ? `${hours}:${twoDigits(minutes)}:${twoDigits(remainingSeconds)}`
    : `${twoDigits(minutes)}:${twoDigits(remainingSeconds)}`;
}

function finiteTime(value: number, fallback: number) {
  return Number.isFinite(value) ? value : fallback;
}

function nonNegativeTime(value: number) {
  return Math.max(0, finiteTime(value, 0));
}

function twoDigits(value: number) {
  return String(value).padStart(2, '0');
}
