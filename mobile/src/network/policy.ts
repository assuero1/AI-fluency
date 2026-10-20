export type DeviceNetworkState = {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
};

export function deriveDeviceConnectivity(state: DeviceNetworkState) {
  const isConnected = state.isConnected ?? null;
  const isInternetReachable = state.isInternetReachable ?? null;
  return {
    isConnected,
    isInternetReachable,
    isOffline: isConnected === false || isInternetReachable === false,
  };
}

export function createConnectivityBridge(setOnline: (online: boolean) => void) {
  let published: boolean | null = null;
  return (state: ReturnType<typeof deriveDeviceConnectivity>) => {
    const knownOnline = state.isConnected === true && state.isInternetReachable !== false;
    const knownOffline = state.isOffline;
    if (!knownOnline && !knownOffline) return;
    const next = knownOnline;
    if (next === published) return;
    published = next;
    setOnline(next);
  };
}
