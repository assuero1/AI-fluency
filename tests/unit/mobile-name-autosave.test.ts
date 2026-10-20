import { describe, expect, it, vi } from 'vitest';

import { createLatestNameSaveController } from '../../mobile/src/features/profile/name-autosave';

describe('mobile profile name autosave', () => {
  it('treats the primed normalized name as a clean baseline', async () => {
    const save = vi.fn(async () => undefined);
    const controller = createLatestNameSaveController(save);
    controller.prime('user-a:en', '  Ana  ');

    expect(controller.isDirty('user-a:en', ' Ana ')).toBe(false);
    await controller.submit('user-a:en', 'Ana');
    await controller.submit('user-a:en', '  Ana ');

    expect(save).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ ownerId: 'user-a:en', status: 'idle', savedValue: 'Ana', requestedValue: 'Ana', error: null });
  });

  it('does not save when an edit is reverted to the baseline before submit', async () => {
    const save = vi.fn(async () => undefined);
    const controller = createLatestNameSaveController(save);
    controller.prime('user-a:en', 'Ana');

    expect(controller.isDirty('user-a:en', 'Ana Maria')).toBe(true);
    expect(controller.isDirty('user-a:en', 'Ana')).toBe(false);
    await controller.submit('user-a:en', 'Ana Maria'.slice(0, 3));

    expect(save).not.toHaveBeenCalled();
  });

  it('coalesces debounce and blur and persists the latest value last', async () => {
    const saves: string[] = [];
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const save = vi.fn(async (value: string) => {
      saves.push(value);
      if (value === 'Ana') await first;
    });
    const controller = createLatestNameSaveController(save);

    const oldRun = controller.submit('user-a:en', 'Ana');
    const duplicate = controller.submit('user-a:en', 'Ana');
    controller.submit('user-a:en', 'Ana Maria');
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(duplicate).toBe(oldRun);
    releaseFirst();
    await controller.whenIdle();

    expect(saves).toEqual(['Ana', 'Ana Maria']);
    expect(controller.getSnapshot()).toMatchObject({ ownerId: 'user-a:en', status: 'saved', savedValue: 'Ana Maria' });
  });

  it('invalidates A so its late result cannot overwrite B state', async () => {
    let rejectA!: (reason: Error) => void;
    const saveA = new Promise<void>((_resolve, reject) => { rejectA = reject; });
    const controller = createLatestNameSaveController(async (value) => {
      if (value === 'Ana') await saveA;
    });

    const stale = controller.submit('user-a:en', 'Ana');
    controller.reset('user-a:en');
    await controller.submit('user-b:es', 'Bea');
    rejectA(new Error('old failure'));
    await stale.catch(() => undefined);

    expect(controller.getSnapshot()).toMatchObject({ ownerId: 'user-b:es', status: 'saved', savedValue: 'Bea', error: null });
  });

  it('publishes only the latest queued failure without an unhandled detached save', async () => {
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const controller = createLatestNameSaveController(async (value) => {
      if (value === 'Ana') await first;
      if (value === 'Ana Maria') throw new Error('latest failed');
    });

    const cycle = controller.submit('user-a:en', 'Ana');
    expect(controller.submit('user-a:en', 'Ana Maria')).toBe(cycle);
    releaseFirst();
    await cycle;

    expect(controller.getSnapshot()).toMatchObject({ ownerId: 'user-a:en', status: 'error', requestedValue: 'Ana Maria' });
    expect(controller.getSnapshot().error?.message).toBe('latest failed');
  });

  it('keeps a failed edit dirty so the same value can be retried', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    const controller = createLatestNameSaveController(save);
    controller.prime('user-a:en', 'Ana');

    await controller.submit('user-a:en', 'Bea');
    expect(controller.getSnapshot()).toMatchObject({ status: 'error', savedValue: 'Ana', requestedValue: 'Bea' });
    await controller.submit('user-a:en', 'Bea');

    expect(save).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toMatchObject({ status: 'saved', savedValue: 'Bea', error: null });
  });
});
