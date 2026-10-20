import { describe, expect, it, vi } from 'vitest';

import { createCommittedProfileTransitionController } from '../../mobile/src/auth/committed-profile-transition';

describe('mobile committed profile transition barrier', () => {
  it('never repeats the committed mutation and blocks writes until B is published', async () => {
    const controller = createCommittedProfileTransitionController();
    const mutate = vi.fn(async () => ({ expectedProfileId: 'profile-b' }));
    const reconcile = vi.fn()
      .mockRejectedValueOnce(new Error('refresh failed'))
      .mockResolvedValueOnce(undefined);

    await expect(controller.run('user-a', mutate, reconcile)).rejects.toThrow('refresh failed');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'server-committed', ownerId: 'user-a', expectedProfileId: 'profile-b' });
    expect(controller.canWrite('user-a')).toBe(false);

    await expect(controller.retry('user-a')).resolves.toBeUndefined();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(controller.canWrite('user-a')).toBe(true);
    expect(controller.getSnapshot().phase).toBe('idle');
  });

  it('coalesces retries and ignores a stale completion after owner reset', async () => {
    const controller = createCommittedProfileTransitionController();
    let release!: () => void;
    const pendingRefresh = new Promise<void>((resolve) => { release = resolve; });
    await expect(controller.run('user-a', async () => ({ expectedProfileId: 'profile-b' }), async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    const first = controller.retry('user-a', () => pendingRefresh);
    const second = controller.retry('user-a');
    expect(second).toBe(first);

    controller.reset('user-a');
    expect(controller.canWrite('user-a')).toBe(true);
    release();
    await first;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', ownerId: null, expectedProfileId: null, error: null });
  });

  it('treats re-entry after commit as refresh-only recovery', async () => {
    const controller = createCommittedProfileTransitionController();
    const firstMutation = vi.fn(async () => ({ expectedProfileId: 'profile-b' }));
    const repeatedMutation = vi.fn(async () => ({ expectedProfileId: 'profile-b' }));
    const reconcile = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);

    await expect(controller.run('user-a', firstMutation, reconcile)).rejects.toThrow('offline');
    await controller.run('user-a', repeatedMutation, reconcile);

    expect(firstMutation).toHaveBeenCalledTimes(1);
    expect(repeatedMutation).not.toHaveBeenCalled();
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().phase).toBe('idle');
  });

  it('keeps B usable and retries only old-scope cleanup after B was published', async () => {
    const controller = createCommittedProfileTransitionController();
    const phases: string[] = [];
    controller.subscribe(() => phases.push(`${controller.getSnapshot().phase}:${controller.getSnapshot().cleanupPhase}`));
    const mutate = vi.fn(async () => ({ expectedProfileId: 'profile-b' }));
    const publish = vi.fn(async () => undefined);
    const cleanup = vi.fn().mockRejectedValueOnce(new Error('cleanup offline')).mockResolvedValueOnce(undefined);

    await expect(controller.run('user-a', mutate, publish, cleanup)).resolves.toBeUndefined();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', cleanupPhase: 'old-scope-cleanup-pending' });
    expect(controller.canWrite('user-a')).toBe(true);

    await controller.retryCleanup('user-a');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', cleanupPhase: 'idle' });
    expect(phases.some((phase) => phase.startsWith('server-committed:'))).toBe(true);
    expect(phases.some((phase) => phase.startsWith('scope-published:'))).toBe(true);
    expect(phases.some((phase) => phase.endsWith(':old-scope-cleanup-pending'))).toBe(true);
  });

  it('observes sync cleanup failure and can publish A→B→C while old cleanup is pending', async () => {
    const controller = createCommittedProfileTransitionController();
    const publishB = vi.fn(async () => undefined);
    const publishC = vi.fn(async () => undefined);
    const cleanupA = vi.fn()
      .mockImplementationOnce(() => { throw new Error('sync cleanup'); })
      .mockRejectedValueOnce(new Error('async cleanup'))
      .mockResolvedValue(undefined);
    const cleanupB = vi.fn(async () => undefined);

    await controller.run('user-a', async () => ({ expectedProfileId: 'profile-b' }), publishB, cleanupA);
    await controller.run('user-a', async () => ({ expectedProfileId: 'profile-c' }), publishC, cleanupB);
    expect(publishB).toHaveBeenCalledTimes(1);
    expect(publishC).toHaveBeenCalledTimes(1);
    expect(controller.canWrite('user-a')).toBe(true);

    await controller.retryCleanup('user-a');
    expect(cleanupA).toHaveBeenCalledTimes(3);
    expect(cleanupB).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().cleanupPhase).toBe('idle');
  });

  it('resolves the UI transition at B publication and supersedes a hung cleanup without stale regression', async () => {
    const controller = createCommittedProfileTransitionController();
    let rejectHung!: (reason: Error) => void;
    let resolveRetry!: () => void;
    const hung = new Promise<void>((_resolve, reject) => { rejectHung = reject; });
    const retried = new Promise<void>((resolve) => { resolveRetry = resolve; });
    const cleanupA = vi.fn()
      .mockImplementationOnce(() => hung)
      .mockImplementationOnce(() => retried);
    const cleanupB = vi.fn(async () => undefined);
    const mutateB = vi.fn(async () => ({ expectedProfileId: 'profile-b' }));
    const publishB = vi.fn(async () => undefined);
    let uiResolved = false;

    const transitionB = controller.run('user-a', mutateB, publishB, cleanupA).then(() => { uiResolved = true; });
    await vi.waitFor(() => expect(controller.getSnapshot().cleanupPhase).toBe('cleaning-old-scope'));
    await transitionB;
    expect(uiResolved).toBe(true);
    expect(controller.canWrite('user-a')).toBe(true);

    const mutateC = vi.fn(async () => ({ expectedProfileId: 'profile-c' }));
    const publishC = vi.fn(async () => undefined);
    await controller.run('user-a', mutateC, publishC, cleanupB);
    expect(mutateB).toHaveBeenCalledTimes(1);
    expect(publishB).toHaveBeenCalledTimes(1);
    expect(mutateC).toHaveBeenCalledTimes(1);
    expect(publishC).toHaveBeenCalledTimes(1);

    const retry = controller.retryCleanup('user-a');
    await Promise.resolve();
    expect(cleanupA).toHaveBeenCalledTimes(2);
    resolveRetry();
    await retry;
    expect(cleanupB).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', cleanupPhase: 'idle', cleanupError: null });

    rejectHung(new Error('stale hung cleanup failed'));
    await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', cleanupPhase: 'idle', cleanupError: null });
  });

  it('ignores a stale hung cleanup after owner reset', async () => {
    const controller = createCommittedProfileTransitionController();
    let rejectOld!: (reason: Error) => void;
    const oldCleanup = new Promise<void>((_resolve, reject) => { rejectOld = reject; });
    await controller.run('user-a', async () => ({ expectedProfileId: 'profile-b' }), async () => undefined, () => oldCleanup);
    controller.reset('user-a');
    await controller.run('user-b', async () => ({ expectedProfileId: 'profile-z' }), async () => undefined);

    rejectOld(new Error('old owner cleanup failed'));
    await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'idle', cleanupPhase: 'idle', cleanupError: null });
  });
});
