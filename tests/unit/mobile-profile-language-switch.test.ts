import { describe, expect, it, vi } from 'vitest';

import { createCommittedProfileTransitionController } from '../../mobile/src/auth/committed-profile-transition';
import { withProfileLanguageSwitchLock } from '../../mobile/src/features/profile/language-switch-action';

describe('mobile Profile language switch integration', () => {
  it('releases the real Profile locks at B publication while old cleanup stays hung', async () => {
    const transition = createCommittedProfileTransitionController();
    const lock = { current: false };
    let pending = false;
    const setPending = vi.fn((value: boolean) => { pending = value; });
    const cleanup = new Promise<void>(() => undefined);

    await withProfileLanguageSwitchLock(lock, setPending, () => transition.run(
      'user-a',
      async () => ({ expectedProfileId: 'profile-b' }),
      async () => undefined,
      () => cleanup,
    ));

    expect(pending).toBe(false);
    expect(lock.current).toBe(false);
    expect(setPending.mock.calls).toEqual([[true], [false]]);
    expect(transition.getSnapshot()).toMatchObject({ phase: 'idle', blocking: false, cleanupPhase: 'cleaning-old-scope' });
  });
});
