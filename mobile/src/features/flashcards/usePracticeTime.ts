import { useEffect, useRef, useCallback } from 'react';
import { AppState } from 'react-native';
import { createPracticeClock } from '@talkito/contracts';
import { apiRequest } from '@/api/client';
import { createIdempotencySlot } from '@/api/idempotency';
import { useIsFocused } from 'expo-router';

export function usePracticeTime(sessionId: string, finished: boolean) {
  const focused = useIsFocused();
  const tracker = useRef<null | { stop: () => Promise<void> }>(null);
  useEffect(() => {
    if (!sessionId || finished || !focused) return;
    const clock = createPracticeClock(() => performance.now());
    const segmentId = createIdempotencySlot().get(sessionId);
    let stopped = false;
    const save = () => apiRequest('/api/practice/flashcards/time', {
      method: 'POST', body: JSON.stringify({ sessionId, segmentId, activeMs: clock.milliseconds() }),
    }).then(() => undefined);
    clock.setActive(AppState.currentState === 'active');
    const stop = async () => { stopped = true; clock.setActive(false); await save(); };
    tracker.current = { stop };
    // Register even a zero checkpoint so the server distinguishes measured time.
    void save().catch(() => undefined);
    const subscription = AppState.addEventListener('change', (state) => {
      clock.setActive(!stopped && state === 'active');
      void save().catch(() => undefined);
    });
    const timer = setInterval(() => { void save().catch(() => undefined); }, 10_000);
    return () => {
      stopped = true; clock.setActive(false);
      clearInterval(timer); subscription.remove(); tracker.current = null;
      void save().catch(() => undefined);
    };
  }, [sessionId, finished, focused]);
  return useCallback(async () => { await tracker.current?.stop(); }, []);
}
