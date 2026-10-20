import { describe, expect, it, vi } from 'vitest';

import { createConnectivityBridge, deriveDeviceConnectivity } from '../../mobile/src/network/policy';
import { createMobileQueryClient } from '../../mobile/src/api/query-client';
import { learningKeys } from '../../mobile/src/api/query-keys';

describe('mobile connectivity lifecycle', () => {
  it('publishes offline and online transitions to the query manager without guessing unknown state', () => {
    const setOnline = vi.fn();
    const bridge = createConnectivityBridge(setOnline);

    bridge(deriveDeviceConnectivity({ isConnected: null, isInternetReachable: null }));
    bridge(deriveDeviceConnectivity({ isConnected: false, isInternetReachable: false }));
    bridge(deriveDeviceConnectivity({ isConnected: true, isInternetReachable: true }));

    expect(setOnline.mock.calls).toEqual([[false], [true]]);
  });

  it('allows safe queries to refresh on reconnect but never queues mutations for automatic replay', () => {
    const client = createMobileQueryClient();
    expect(client.getDefaultOptions().queries?.refetchOnReconnect).toBe(true);
    expect(client.getDefaultOptions().mutations).toMatchObject({ retry: false, networkMode: 'always' });
  });

  it('keeps visited screens cached while explicit learning updates still invalidate them', async () => {
    const client = createMobileQueryClient();
    expect(client.getDefaultOptions().queries).toMatchObject({ staleTime: 300_000, gcTime: 1_800_000 });
    const key = learningKeys.home({ userId: 'learner', profileId: 'en' });
    let requests = 0;
    const options = { queryKey: key, queryFn: async () => ({ greeting: `hello-${++requests}` }) };
    await client.fetchQuery(options);
    await client.fetchQuery(options);
    expect(requests).toBe(1);

    await client.invalidateQueries({ queryKey: key, refetchType: 'none' });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    await client.fetchQuery(options);
    expect(requests).toBe(2);
    client.clear();
  });
});
