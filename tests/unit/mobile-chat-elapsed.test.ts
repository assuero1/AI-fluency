import { describe, expect, it } from 'vitest';

import { createConversationClock, formatConversationTime, initialConversationClockSnapshot, isConversationTimerActive } from '../../mobile/src/features/chat/conversation-clock';
import { loadConversationClock, saveConversationClock } from '../../mobile/src/features/chat/conversation-clock-storage';

describe('mobile conversation clock', () => {
  it('starts at zero when a new chat appears after the AI preparation delay', () => {
    const startedAt = new Date(1_000).toISOString();
    const clock = createConversationClock(121_000);
    clock.restore(initialConversationClockSnapshot(startedAt, 121_000), 121_000);
    clock.resume(121_000);

    expect(clock.elapsedSeconds(startedAt, 121_000)).toBe(0);
    expect(clock.elapsedSeconds(startedAt, 131_000)).toBe(10);
    expect(clock.pausedMs(131_000)).toBe(120_000);
  });

  it('keeps the initial wait paused until the chat becomes active on screen', () => {
    const startedAt = new Date(1_000).toISOString();
    const clock = createConversationClock(121_000);
    clock.restore(initialConversationClockSnapshot(startedAt, 121_000), 121_000);

    clock.pause(121_000); // chat data loaded while the app was backgrounded
    clock.resume(181_000); // app returns to the visible chat
    expect(clock.elapsedSeconds(startedAt, 181_000)).toBe(0);

    clock.pause(191_000); // user navigates to another screen
    clock.resume(251_000);
    expect(clock.elapsedSeconds(startedAt, 261_000)).toBe(20);
    expect(clock.pausedMs(261_000)).toBe(240_000);
  });

  it('accumulates paused time while the app is in background', () => {
    const clock = createConversationClock(1_000);
    clock.pause(6_000);
    clock.resume(11_000);
    expect(clock.pausedMs()).toBe(5_000);
  });

  it('only counts time while the chat screen is active in the foreground', () => {
    const clock = createConversationClock(1_000);
    const sync = (now: number, appState: string, isScreenFocused: boolean) => {
      if (isConversationTimerActive(appState, isScreenFocused)) clock.resume(now);
      else clock.pause(now);
    };

    expect(isConversationTimerActive('active', true)).toBe(true);
    expect(isConversationTimerActive('inactive', true)).toBe(false);
    expect(isConversationTimerActive('background', true)).toBe(false);
    expect(isConversationTimerActive('active', false)).toBe(false);

    sync(5_000, 'inactive', true); // phone locks or system overlay takes focus
    sync(20_000, 'active', true);
    sync(30_000, 'active', false); // another Talkito screen is on top
    sync(40_000, 'active', true);

    expect(clock.pausedMs(45_000)).toBe(25_000);
    expect(clock.elapsedSeconds(new Date(1_000).toISOString(), 45_000)).toBe(19);
  });

  it('handles repeated transitions without counting a pause twice', () => {
    const clock = createConversationClock(1_000);
    clock.pause(2_000);
    clock.pause(4_000);
    clock.resume(7_000);
    clock.resume(9_000);
    clock.pause(10_000);
    expect(clock.pausedMs(13_000)).toBe(8_000);
  });

  it('restores the pause accumulated while the chat screen was unmounted', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const startedAt = new Date(1_000).toISOString();
    const firstMount = createConversationClock(1_000);
    firstMount.pause(11_000);
    await saveConversationClock('conversation-1', startedAt, firstMount.snapshot(), storage);

    const restored = await loadConversationClock('conversation-1', startedAt, storage);
    expect(restored).not.toBeNull();
    const secondMount = createConversationClock(31_000);
    secondMount.restore(restored!, 31_000);
    secondMount.resume(31_000);

    expect(secondMount.pausedMs(36_000)).toBe(20_000);
    expect(secondMount.elapsedSeconds(startedAt, 36_000)).toBe(15);
  });

  it('discards persisted clock state from another start of the conversation', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    await saveConversationClock('conversation-1', new Date(1_000).toISOString(), { accumulatedPausedMs: 5_000, pausedAt: 10_000 }, storage);

    await expect(loadConversationClock('conversation-1', new Date(2_000).toISOString(), storage)).resolves.toBeNull();
    expect(values.size).toBe(0);
  });

  it('does not count a day offline when the process dies with a running clock', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    };
    const startedAt = new Date(1_000).toISOString();
    const firstMount = createConversationClock(1_000);
    await saveConversationClock('conversation-1', startedAt, firstMount.snapshot(), storage, 61_000);
    const nextDay = 86_401_000;
    const secondMount = createConversationClock(nextDay);
    secondMount.restore((await loadConversationClock('conversation-1', startedAt, storage))!, nextDay);
    secondMount.resume(nextDay);
    expect(secondMount.elapsedSeconds(startedAt, nextDay)).toBe(60);
    expect(secondMount.elapsedSeconds(startedAt, nextDay + 30_000)).toBe(90);
  });

  it('does not assume legacy running snapshots were active while the app was closed', async () => {
    const startedAt = new Date(1_000).toISOString();
    const storage = {
      getItem: async () => JSON.stringify({ startedAt, accumulatedPausedMs: 5_000, pausedAt: null }),
      setItem: async () => {},
      removeItem: async () => {},
    };
    const now = 86_401_000;
    const clock = createConversationClock(now);
    clock.restore((await loadConversationClock('legacy', startedAt, storage))!, now);
    clock.resume(now);
    expect(clock.elapsedSeconds(startedAt, now)).toBe(0);
    expect(clock.elapsedSeconds(startedAt, now + 30_000)).toBe(30);
  });

  it('excludes an overnight timer suspension even if no background callback ran', () => {
    const startedAt = new Date(1_000).toISOString();
    const clock = createConversationClock(1_000);
    const nextDay = 86_401_000;
    clock.recoverAfterTimerSuspension(61_000, true, nextDay);
    expect(clock.elapsedSeconds(startedAt, nextDay)).toBe(60);
    expect(clock.elapsedSeconds(startedAt, nextDay + 30_000)).toBe(90);
  });

  it('keeps normal timer ticks running and a suspended unfocused chat paused', () => {
    const startedAt = new Date(1_000).toISOString();
    const clock = createConversationClock(1_000);
    clock.recoverAfterTimerSuspension(1_000, true, 2_000);
    expect(clock.elapsedSeconds(startedAt, 2_000)).toBe(1);
    clock.recoverAfterTimerSuspension(2_000, false, 86_401_000);
    expect(clock.elapsedSeconds(startedAt, 86_401_000)).toBe(1);
  });

  it('formats elapsed time for the chat header', () => {
    expect(formatConversationTime(0)).toBe('00:00');
    expect(formatConversationTime(65)).toBe('01:05');
    expect(formatConversationTime(3_661)).toBe('1:01:01');
  });
});
