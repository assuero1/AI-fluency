import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import { createPracticeClock } from '@talkito/contracts';

/** Only foreground answer time; submitted checkpoints are durable on the server. */
export function useNewWordsResponseTime(sentenceId: string | null, waitingForAnswer: boolean) {
  const focused = useIsFocused();
  const tracker = useRef({ sentenceId, clock: createPracticeClock(() => performance.now()) });
  if (tracker.current.sentenceId !== sentenceId) {
    tracker.current = { sentenceId, clock: createPracticeClock(() => performance.now()) };
  }
  useEffect(() => {
    const clock = tracker.current.clock;
    const enabled = Boolean(sentenceId && waitingForAnswer && focused);
    clock.setActive(enabled && AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', state => clock.setActive(enabled && state === 'active'));
    const timer = setInterval(() => clock.milliseconds(), 10_000);
    return () => { clock.setActive(false); subscription.remove(); clearInterval(timer); };
  }, [sentenceId, waitingForAnswer, focused]);
  return () => tracker.current.clock.milliseconds();
}
