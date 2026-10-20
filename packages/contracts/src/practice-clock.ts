/** Monotonic foreground time. Each mounted session has its own checkpoint ID. */
export function createPracticeClock(now: () => number) {
  let total = 0;
  let started: number | null = null;
  const sample = () => {
    if (started === null) return;
    const timestamp = now();
    const delta = Math.max(0, timestamp - started);
    // A suspended JS runtime may miss the background callback. Keep at most
    // one checkpoint interval from an unobserved gap.
    total += delta <= 20_000 ? delta : 10_000;
    started = timestamp;
  };
  return {
    setActive(active: boolean) {
      sample();
      started = active ? now() : null;
    },
    milliseconds() {
      sample();
      return Math.round(total);
    },
  };
}
