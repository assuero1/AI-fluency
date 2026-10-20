import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { createPracticeNavigationController } from '../../mobile/src/features/practice-navigation-controller';

describe('secondary practice navigation controller', () => {
  it('is wired to focus lifecycle in Calendar, Day, Word and Summary', () => {
    for (const path of [
      '../../mobile/src/features/calendar/CalendarScreen.tsx',
      '../../mobile/src/features/calendar/CalendarDayScreen.tsx',
      '../../mobile/src/features/words/WordDetailScreen.tsx',
      '../../mobile/src/features/summary/SummaryPracticeActions.tsx',
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8');
      expect(source).toContain('createPracticeNavigationController');
      expect(source).toContain('useFocusEffect');
      expect(source).toContain('practiceController.focus()');
      expect(source).toContain('practiceController.blur()');
    }
  });
  it('releases visual busy before push while keeping the transition lock until Back/focus', async () => {
    const states: Array<{ busyKey: string | null; error: string | null }> = [];
    const controller = createPracticeNavigationController((state) => states.push(state));
    const navigate = vi.fn(() => expect(controller.getSnapshot().busyKey).toBeNull());
    const mutate = vi.fn(async () => 'conversation-1');

    controller.focus();
    const first = controller.run('focus', mutate, navigate);
    const duplicate = controller.run('focus', mutate, navigate);
    await expect(duplicate).resolves.toBe(false);
    await expect(first).resolves.toBe(true);
    expect(mutate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('conversation-1');

    controller.blur();
    controller.focus();
    await expect(controller.run('focus', async () => 'conversation-2', navigate)).resolves.toBe(true);
    expect(navigate).toHaveBeenLastCalledWith('conversation-2');
    expect(states.at(-1)).toEqual({ busyKey: null, error: null });
  });

  it('exposes failure, releases the lock for retry and suppresses stale navigation after blur', async () => {
    const states: Array<{ busyKey: string | null; error: string | null }> = [];
    const controller = createPracticeNavigationController((state) => states.push(state));
    controller.focus();
    await expect(controller.run('word', async () => { throw new Error('offline'); }, vi.fn())).resolves.toBe(false);
    expect(states.at(-1)).toEqual({ busyKey: null, error: 'offline' });
    await expect(controller.run('word', async () => 'ok', vi.fn())).resolves.toBe(true);
    controller.blur();
    controller.focus();

    let resolve!: (value: string) => void;
    const pending = new Promise<string>((done) => { resolve = done; });
    const navigate = vi.fn();
    const request = controller.run('word', () => pending, navigate);
    controller.blur();
    resolve('late');
    await expect(request).resolves.toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps the transition locked while navigate runs and rearms only after blur/focus', async () => {
    const controller = createPracticeNavigationController(() => undefined);
    const mutate = vi.fn(async () => 'first');
    let duringNavigate: Promise<boolean> | undefined;
    controller.focus();
    await expect(controller.run('word', mutate, () => {
      duringNavigate = controller.run('word', mutate, vi.fn());
    })).resolves.toBe(true);
    await expect(duringNavigate).resolves.toBe(false);
    await expect(controller.run('word', mutate, vi.fn())).resolves.toBe(false);
    expect(mutate).toHaveBeenCalledOnce();
    controller.blur();
    controller.focus();
    await expect(controller.run('word', mutate, vi.fn())).resolves.toBe(true);
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it('does not let a stale rejection unlock a newer generation', async () => {
    let rejectA!: (error: Error) => void;
    let resolveB!: (value: string) => void;
    const a = new Promise<string>((_resolve, reject) => { rejectA = reject; });
    const b = new Promise<string>((resolve) => { resolveB = resolve; });
    const controller = createPracticeNavigationController(() => undefined);
    const calls = vi.fn();
    controller.focus();
    const first = controller.run('a', () => { calls(); return a; }, vi.fn());
    controller.blur();
    controller.focus();
    const second = controller.run('b', () => { calls(); return b; }, vi.fn());
    rejectA(new Error('stale'));
    await expect(first).resolves.toBe(false);
    await expect(controller.run('third', async () => { calls(); return 'third'; }, vi.fn())).resolves.toBe(false);
    expect(calls).toHaveBeenCalledTimes(2);
    resolveB('second');
    await expect(second).resolves.toBe(true);
  });
});
