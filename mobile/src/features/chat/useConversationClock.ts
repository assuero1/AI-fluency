import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { AppState, type AppStateStatus } from 'react-native';

import { createConversationClock, initialConversationClockSnapshot, isConversationTimerActive } from './conversation-clock';
import { loadConversationClock, saveConversationClock } from './conversation-clock-storage';

export function useConversationClock(conversationId?: string, startedAt?: string) {
  const isScreenFocused = useIsFocused();
  const clockRef = useRef(createConversationClock());
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const isScreenFocusedRef = useRef(isScreenFocused);
  const startedAtRef = useRef(startedAt);
  const conversationIdRef = useRef(conversationId);
  const hydratedRef = useRef(false);
  const lastObservedAtRef = useRef(0);
  const lastSavedAtRef = useRef(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const update = useCallback((now = Date.now()) => {
    if (!hydratedRef.current) return;
    // JS timers may be suspended without a final lifecycle callback. Exclude
    // the unobserved gap, including when the process survives in background.
    clockRef.current.recoverAfterTimerSuspension(lastObservedAtRef.current,
      isConversationTimerActive(appStateRef.current, isScreenFocusedRef.current), now);
    lastObservedAtRef.current = now;
    const activeStartedAt = startedAtRef.current;
    setElapsedSeconds(activeStartedAt ? clockRef.current.elapsedSeconds(activeStartedAt, now) : 0);
    const id = conversationIdRef.current;
    if (id && activeStartedAt && now - lastSavedAtRef.current >= 10_000) {
      lastSavedAtRef.current = now;
      void saveConversationClock(id, activeStartedAt, clockRef.current.snapshot()).catch(() => undefined);
    }
  }, []);

  const synchronize = useCallback((now = Date.now()) => {
    if (!hydratedRef.current) return;
    // Handle a suspended timer before resuming the clock on foreground entry.
    update(now);
    const clock = clockRef.current;
    if (isConversationTimerActive(appStateRef.current, isScreenFocusedRef.current)) clock.resume(now);
    else clock.pause(now);
    update(now);
    const id = conversationIdRef.current;
    const activeStartedAt = startedAtRef.current;
    if (id && activeStartedAt) void saveConversationClock(id, activeStartedAt, clock.snapshot()).catch(() => undefined);
  }, [update]);

  useEffect(() => {
    isScreenFocusedRef.current = isScreenFocused;
    synchronize();
  }, [isScreenFocused, synchronize]);

  useEffect(() => {
    const clock = clockRef.current;
    const id = conversationId;
    let active = true;
    const now = Date.now();
    lastObservedAtRef.current = now;
    lastSavedAtRef.current = now;
    clock.reset(now);
    hydratedRef.current = false;
    conversationIdRef.current = id;
    startedAtRef.current = startedAt;
    appStateRef.current = AppState.currentState;
    if (id && startedAt) {
      void loadConversationClock(id, startedAt)
        .catch(() => null)
        .then((snapshot) => {
          if (!active) return;
          const hydratedAt = Date.now();
          clock.restore(snapshot ?? initialConversationClockSnapshot(startedAt, hydratedAt), hydratedAt);
          lastObservedAtRef.current = hydratedAt;
          lastSavedAtRef.current = hydratedAt;
          hydratedRef.current = true;
          synchronize(hydratedAt);
        });
    } else {
      hydratedRef.current = true;
      synchronize(now);
    }
    const subscription = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;
      synchronize();
    });
    const timer = setInterval(update, 1000);
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
      if (!hydratedRef.current || !id || !startedAt) return;
      clock.pause();
      void saveConversationClock(id, startedAt, clock.snapshot()).catch(() => undefined);
    };
  }, [conversationId, startedAt, synchronize, update]);

  const currentPausedMs = useCallback(() => {
    if (!hydratedRef.current) {
      const start = Date.parse(startedAtRef.current ?? '');
      return Number.isFinite(start) ? Math.max(0, Date.now() - start) : 0;
    }
    update();
    return clockRef.current.pausedMs();
  }, [update]);
  return { elapsedSeconds, currentPausedMs };
}
