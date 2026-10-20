type Unsubscribe = () => void;

export function createProfileCleanupLifecycleBinding(
  retryCleanup: () => void | Promise<void>,
  subscribeAppState: (listener: (state: string) => void) => Unsubscribe,
  subscribeConnectivity: (listener: (online: boolean) => void) => Unsubscribe,
) {
  const retryBestEffort = () => {
    void Promise.resolve().then(retryCleanup).catch(() => undefined);
  };
  return {
    mount() {
      retryBestEffort();
      const removeAppState = subscribeAppState((state) => {
        if (state === 'active') retryBestEffort();
      });
      const removeConnectivity = subscribeConnectivity((online) => {
        if (online) retryBestEffort();
      });
      let mounted = true;
      return () => {
        if (!mounted) return;
        mounted = false;
        removeAppState();
        removeConnectivity();
      };
    },
  };
}
