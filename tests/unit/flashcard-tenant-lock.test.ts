import { describe, expect, it, vi } from 'vitest';

import { createTenantScopedOperationLock } from '../../lib/learning/tenant-operation-lock';

describe('tenant scoped flashcard service lock', () => {
  it('never shares a promise between two users with identical public ids', async () => {
    const lock = createTenantScopedOperationLock<string>();
    let release!: () => void;
    const owner = lock.run('user-a:profile-a:session-x:complete-x', () => new Promise<string>((resolve) => { release = () => resolve('owner-result'); }));
    const attackerOperation = vi.fn(async () => 'attacker-result');
    const attacker = lock.run('user-b:profile-b:session-x:complete-x', attackerOperation);
    release();
    expect(await owner).toBe('owner-result');
    expect(await attacker).toBe('attacker-result');
    expect(attackerOperation).toHaveBeenCalledTimes(1);
  });

  it('coalesces only the exact authenticated operation key', async () => {
    const lock = createTenantScopedOperationLock<string>();
    const operation = vi.fn(async () => 'same-result');
    const [first, second] = await Promise.all([lock.run('u:p:s:attempt:a', operation), lock.run('u:p:s:attempt:a', operation)]);
    expect([first, second]).toEqual(['same-result', 'same-result']);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
