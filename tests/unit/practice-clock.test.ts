import { describe, expect, it } from 'vitest';
import { createPracticeClock } from '../../packages/contracts/src/practice-clock';

describe('practice foreground clock', () => {
  it('excludes 124 minutes in background and preserves resumed time', () => {
    let now = 0;
    const clock = createPracticeClock(() => now);
    clock.setActive(true);
    now = 10_000; expect(clock.milliseconds()).toBe(10_000);
    now = 15_000; clock.setActive(false);
    now += 124 * 60_000; expect(clock.milliseconds()).toBe(15_000);
    clock.setActive(true);
    now += 8_000; expect(clock.milliseconds()).toBe(23_000);
    clock.setActive(false);
    now += 30_000; expect(clock.milliseconds()).toBe(23_000);
  });
  it('samples continuously without double counting repeated saves', () => {
    let now = 0;
    const clock = createPracticeClock(() => now);
    clock.setActive(true);
    for (let i = 1; i <= 60; i++) {
      now += 10_000;
      expect(clock.milliseconds()).toBe(i * 10_000);
      expect(clock.milliseconds()).toBe(i * 10_000);
    }
  });
  it('bounds a suspension even if the OS misses the pause callback', () => {
    let now = 0;
    const clock = createPracticeClock(() => now);
    clock.setActive(true);
    now = 7_440_000;
    expect(clock.milliseconds()).toBe(10_000);
    now += 3_000; expect(clock.milliseconds()).toBe(13_000);
  });
});
