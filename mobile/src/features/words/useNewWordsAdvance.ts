import { useEffect, useState } from 'react';

export const AUTO_ADVANCE_MS = 4_000;

type Timer = ReturnType<typeof setTimeout>;

export function createNewWordsAdvanceController(
  initialAdvance: () => void,
  timers: { set: (callback: () => void, delay: number) => Timer; clear: (timer: Timer) => void } = {
    set: (callback, delay) => setTimeout(callback, delay),
    clear: (timer) => clearTimeout(timer),
  },
) {
  let advance = initialAdvance;
  let active = false;
  let armed = false;
  let audioPlaying = false;
  let waitingForAudio = false;
  let replayPending = false;
  let replayPlaying = false;
  let completed = false;
  let timer: Timer | null = null;

  function clearTimer() {
    if (timer) timers.clear(timer);
    timer = null;
  }

  function finish() {
    if (!active || completed) return;
    clearTimer();
    completed = true;
    waitingForAudio = false;
    replayPending = false;
    replayPlaying = false;
    advance();
  }

  function schedule() {
    if (!active || completed) return;
    armed = true;
    clearTimer();
    waitingForAudio = false;
    timer = timers.set(() => {
      timer = null;
      if (!active || completed) return;
      if (audioPlaying) {
        waitingForAudio = true;
        return;
      }
      finish();
    }, AUTO_ADVANCE_MS);
  }

  return {
    setAdvance(next: () => void) { advance = next; },
    begin() {
      clearTimer();
      active = true;
      armed = false;
      audioPlaying = false;
      waitingForAudio = false;
      replayPending = false;
      replayPlaying = false;
      completed = false;
    },
    schedule,
    audioStarted(_replay = false) {
      if (!active || completed) return;
      audioPlaying = true;
    },
    replayRequested() {
      if (!active || completed || !armed) return;
      clearTimer();
      waitingForAudio = false;
      replayPending = true;
      replayPlaying = false;
    },
    replayStarted() {
      if (!active || completed) return;
      audioPlaying = true;
      if (armed && replayPending) replayPlaying = true;
    },
    audioEnded() {
      if (!active || completed) return;
      audioPlaying = false;
      if (!armed) return;
      if (waitingForAudio) {
        finish();
        return;
      }
      if (replayPending && replayPlaying) {
        replayPending = false;
        replayPlaying = false;
        schedule();
      }
    },
    audioInterrupted() {
      if (!active || completed) return;
      audioPlaying = false;
      if (!armed) return;
      if (waitingForAudio) {
        finish();
        return;
      }
      if (replayPending) {
        replayPending = false;
        replayPlaying = false;
        schedule();
      }
    },
    cancel() {
      clearTimer();
      active = false;
      armed = false;
      audioPlaying = false;
      waitingForAudio = false;
      replayPending = false;
      replayPlaying = false;
      completed = true;
    },
  };
}

export function useNewWordsAdvance(onAdvance: () => void) {
  const [controller] = useState(() => {
    const created = createNewWordsAdvanceController(onAdvance);
    created.begin();
    return created;
  });
  useEffect(() => { controller.setAdvance(onAdvance); }, [controller, onAdvance]);
  useEffect(() => () => controller.cancel(), [controller]);
  return controller;
}
