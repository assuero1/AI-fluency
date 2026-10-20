import { describe, expect, it, vi } from 'vitest';

import { createAuthRefreshAppStateBinding } from '../../mobile/src/auth/auth-refresh-binding';

describe('mobile auth AppState binding', () => {
  it('keeps one listener alive until the last provider releases it', () => {
    let onChange: (state: string) => void = () => undefined;
    const remove = vi.fn();
    const auth = { startAutoRefresh: vi.fn(), stopAutoRefresh: vi.fn() };
    const binding = createAuthRefreshAppStateBinding(auth, (listener) => {
      onChange = listener;
      return { remove };
    });

    const releaseA = binding.acquire();
    const releaseB = binding.acquire();
    expect(auth.startAutoRefresh).toHaveBeenCalledTimes(1);
    releaseA();
    expect(remove).not.toHaveBeenCalled();
    onChange('active');
    expect(auth.startAutoRefresh).toHaveBeenCalledTimes(2);
    releaseB();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(auth.stopAutoRefresh).toHaveBeenCalledTimes(1);
    releaseB();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
