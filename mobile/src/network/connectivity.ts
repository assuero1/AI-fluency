import * as Network from 'expo-network';

import { deriveDeviceConnectivity } from '@/network/policy';

export type ConnectivitySnapshot = {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
  isOffline: boolean;
};

const listeners = new Set<() => void>();
let snapshot: ConnectivitySnapshot = {
  isConnected: null,
  isInternetReachable: null,
  isOffline: false,
};

function update(next: Pick<ConnectivitySnapshot, 'isConnected' | 'isInternetReachable'>) {
  const derived = deriveDeviceConnectivity(next);
  if (
    snapshot.isConnected === derived.isConnected
    && snapshot.isInternetReachable === derived.isInternetReachable
    && snapshot.isOffline === derived.isOffline
  ) return;
  snapshot = derived;
  listeners.forEach((listener) => listener());
}

function fromNetworkState(state: Network.NetworkState) {
  update({
    isConnected: state.isConnected ?? null,
    isInternetReachable: state.isInternetReachable ?? null,
  });
}

export function subscribeConnectivity(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getConnectivitySnapshot() {
  return snapshot;
}

export function initializeConnectivity() {
  let active = true;
  void Network.getNetworkStateAsync().then((state) => {
    if (active) fromNetworkState(state);
  }).catch(() => undefined);
  const subscription = Network.addNetworkStateListener(fromNetworkState);
  return () => {
    active = false;
    subscription.remove();
  };
}
