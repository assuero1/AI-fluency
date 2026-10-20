import { describe, expect, it, vi } from 'vitest';

import { createRecoverableTransitionQueue } from '../../mobile/src/auth/session-transition';

describe('mobile session transition queue', () => {
  it('reports a failed cleanup and retries the barrier before a later identity is published', async () => {
    const errors: Error[] = [];
    const queue = createRecoverableTransitionQueue((error) => errors.push(error));
    const cleanup = vi.fn()
      .mockRejectedValueOnce(new Error('cleanup failed'))
      .mockResolvedValueOnce(undefined);
    let pendingCleanupUserId: string | null = null;
    const published: string[] = [];

    const transition = (nextUserId: string) => queue.enqueue(async () => {
      pendingCleanupUserId ??= 'A';
      await cleanup(pendingCleanupUserId);
      pendingCleanupUserId = null;
      published.push(nextUserId);
    });

    await expect(transition('B')).rejects.toThrow('cleanup failed');
    expect(errors.map((error) => error.message)).toEqual(['cleanup failed']);
    expect(published).toEqual([]);

    await expect(transition('C')).resolves.toBeUndefined();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(published).toEqual(['C']);
  });
});
