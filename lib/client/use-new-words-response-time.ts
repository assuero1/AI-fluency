'use client';
import { useEffect, useRef } from 'react';
import { createPracticeClock } from '@talkito/contracts';
import { bindNewWordsResponseClock } from './new-words-response-clock';

export function useNewWordsResponseTime(sentenceId: string | null, waitingForAnswer: boolean) {
  const tracker = useRef({ sentenceId, clock: createPracticeClock(() => performance.now()) });
  if (tracker.current.sentenceId !== sentenceId) {
    tracker.current = { sentenceId, clock: createPracticeClock(() => performance.now()) };
  }
  useEffect(() => {
    if (!sentenceId || !waitingForAnswer) return;
    return bindNewWordsResponseClock(tracker.current.clock, document, window);
  }, [sentenceId, waitingForAnswer]);
  return () => tracker.current.clock.milliseconds();
}
