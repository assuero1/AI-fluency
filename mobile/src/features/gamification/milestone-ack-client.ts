export type MilestoneAckInput = { userId: string; profileId: string; day: string; milestone: number };

export function milestoneAckIdentityKey(identity: MilestoneAckInput) {
  return `${identity.userId}:${identity.profileId}:${identity.day}:${identity.milestone}`;
}

export function createMilestoneAckClient(defaultRequest?: (identity: MilestoneAckInput) => Promise<unknown>) {
  const pending = new Set<string>();
  const acknowledged = new Set<string>();
  let currentKey: string | null = null;
  let snapshot = { busy: false, acknowledged: false, error: null as string | null };

  function present(identity: MilestoneAckInput) {
    const key = milestoneAckIdentityKey(identity);
    if (key !== currentKey) {
      currentKey = key;
      snapshot = { busy: pending.has(key), acknowledged: acknowledged.has(key), error: null };
    }
    return key;
  }

  async function run(key: string, identity: MilestoneAckInput, request: (identity: MilestoneAckInput) => Promise<unknown>) {
    try {
      await request(identity);
      acknowledged.add(key);
      if (currentKey === key) snapshot = { busy: false, acknowledged: true, error: null };
      return true;
    } catch (error) {
      if (currentKey === key) snapshot = { busy: false, acknowledged: false, error: error instanceof Error ? error.message : 'Não foi possível confirmar o marco.' };
      return false;
    } finally {
      pending.delete(key);
    }
  }

  function tryAcknowledge(identity: MilestoneAckInput, request = defaultRequest) {
    const key = present(identity);
    if (pending.has(key) || acknowledged.has(key) || !request) return null;
    pending.add(key);
    snapshot = { busy: true, acknowledged: false, error: null };
    return run(key, identity, request);
  }

  return {
    getSnapshot: () => snapshot,
    present,
    tryAcknowledge,
    async acknowledge(identity: MilestoneAckInput, request = defaultRequest) {
      return (await tryAcknowledge(identity, request)) ?? false;
    },
  };
}
