import { describe, expect, it, vi } from 'vitest';

import { createProfileCleanupLifecycleBinding } from '../../mobile/src/auth/profile-cleanup-lifecycle';

describe('mobile profile cleanup lifecycle retry', () => {
  it('retries best-effort on mount, foreground and reconnect with exact cleanup/remount behavior', async () => {
    let appState: (state: string) => void = () => undefined;
    let connectivity: (online: boolean) => void = () => undefined;
    const removeAppState = vi.fn(() => { appState = () => undefined; });
    const removeConnectivity = vi.fn(() => { connectivity = () => undefined; });
    const retry = vi.fn().mockRejectedValueOnce(new Error('observed cleanup failure')).mockResolvedValue(undefined);
    const binding = createProfileCleanupLifecycleBinding(
      retry,
      (listener) => { appState = listener; return removeAppState; },
      (listener) => { connectivity = listener; return removeConnectivity; },
    );

    const unmountA = binding.mount();
    await Promise.resolve();
    appState('active');
    connectivity(false);
    connectivity(true);
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(3);

    unmountA();
    expect(removeAppState).toHaveBeenCalledTimes(1);
    expect(removeConnectivity).toHaveBeenCalledTimes(1);
    const unmountB = binding.mount();
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(4);
    unmountB();
    expect(removeAppState).toHaveBeenCalledTimes(2);
    expect(removeConnectivity).toHaveBeenCalledTimes(2);
  });
});
