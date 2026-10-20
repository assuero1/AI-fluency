import { describe, expect, it } from 'vitest';

import { claimCelebrationEvent, celebrationPlan } from './celebration-contract';

describe('SessionCelebration behavior', () => {
  it('runs feedback and motion once for a new event in normal mode', () => {
    expect(celebrationPlan({ firstPresentation: true, reducedMotion: false })).toEqual({ feedback: true, animate: true, particles: true });
    expect(celebrationPlan({ firstPresentation: false, reducedMotion: false })).toEqual({ feedback: false, animate: false, particles: false });
  });

  it('keeps one feedback event but removes particles and timing under reduced motion', () => {
    expect(celebrationPlan({ firstPresentation: true, reducedMotion: true })).toEqual({ feedback: true, animate: false, particles: false });
  });

  it('claims a persisted event once across concurrent mounts and reopen', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
    };
    const claims = await Promise.all([
      claimCelebrationEvent('session:1', 'u:p', storage),
      claimCelebrationEvent('session:1', 'u:p', storage),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    await expect(claimCelebrationEvent('session:1', 'u:p', storage)).resolves.toBe(false);
    await expect(claimCelebrationEvent('session:1', 'u:q', storage)).resolves.toBe(true);
  });

});
