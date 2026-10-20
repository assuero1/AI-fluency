"use client";
import { useCallback, useEffect, useRef } from 'react';
import { useUiLanguage, useLearningFetch } from "@/components/LanguageProvider";
import { createPracticeClock } from '@talkito/contracts';

export function useFlashcardPracticeTime(sessionId: string, finished: boolean) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const tracker = useRef<null | { stop: () => Promise<void> }>(null);
  useEffect(() => {
    if (!sessionId || finished) return;
    const clock = createPracticeClock(() => performance.now());
    const segmentId = crypto.randomUUID();
    let stopped = false;
    const save = async () => {
      const response = await fetch('/api/practice/flashcards/time', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ sessionId, segmentId, activeMs: clock.milliseconds() }),
      });
      if (!response.ok) throw new Error(t('wu.voice.timeFailed'));
    };
    clock.setActive(document.visibilityState === 'visible');
    tracker.current = { stop: async () => { stopped = true; clock.setActive(false); await save(); } };
    void save().catch(() => undefined);
    const visibility = () => {
      clock.setActive(!stopped && document.visibilityState === 'visible');
      void save().catch(() => undefined);
    };
    const leave = () => { clock.setActive(false); void save().catch(() => undefined); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leave);
    const timer = setInterval(() => { void save().catch(() => undefined); }, 10_000);
    return () => {
      clearInterval(timer); clock.setActive(false); tracker.current = null;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leave);
      void save().catch(() => undefined);
    };
  }, [sessionId, finished, fetch, t]);
  return useCallback(async () => { await tracker.current?.stop(); }, []);
}
