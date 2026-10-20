export type FirstPlayingMetric = {
  ownerId: string;
  sentenceIndex: number;
  firstPlayingMs: number;
  acousticFirstSound: 'not_measured';
};

const recentFirstPlayingMetrics: FirstPlayingMetric[] = [];

export function recordFirstPlayingMetric(metric: FirstPlayingMetric) {
  recentFirstPlayingMetrics.push(metric);
  if (recentFirstPlayingMetrics.length > 20) recentFirstPlayingMetrics.shift();
}

export function getRecentFirstPlayingMetrics() {
  return recentFirstPlayingMetrics.map((metric) => ({ ...metric }));
}

export function clearFirstPlayingMetrics() { recentFirstPlayingMetrics.length = 0; }

export function createPlaybackMetrics(now: () => number = () => performance.now()) {
  let started: { ownerId: string; sentenceIndex: number; at: number } | null = null;
  let recorded = false;
  return {
    begin(ownerId: string, sentenceIndex: number) {
      started = { ownerId, sentenceIndex, at: now() };
      recorded = false;
    },
    markFirstPlaying(): FirstPlayingMetric | null {
      if (!started || recorded) return null;
      recorded = true;
      return {
        ownerId: started.ownerId,
        sentenceIndex: started.sentenceIndex,
        firstPlayingMs: Math.max(0, Number((now() - started.at).toFixed(1))),
        acousticFirstSound: 'not_measured',
      };
    },
    cancel() { started = null; recorded = false; },
  };
}
