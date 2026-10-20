type AuthRefresh = { startAutoRefresh(): void; stopAutoRefresh(): void };
type Subscription = { remove(): void };

export function createAuthRefreshAppStateBinding(
  auth: AuthRefresh,
  subscribe: (listener: (state: string) => void) => Subscription,
) {
  let owners = 0;
  let subscription: Subscription | null = null;
  return {
    acquire() {
      let released = false;
      owners += 1;
      if (owners === 1) {
        subscription = subscribe((state) => {
          if (state === 'active') auth.startAutoRefresh();
          else auth.stopAutoRefresh();
        });
        auth.startAutoRefresh();
      }
      return () => {
        if (released) return;
        released = true;
        owners = Math.max(0, owners - 1);
        if (owners > 0) return;
        subscription?.remove();
        subscription = null;
        auth.stopAutoRefresh();
      };
    },
  };
}
