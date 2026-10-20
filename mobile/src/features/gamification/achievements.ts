import AsyncStorage from '@react-native-async-storage/async-storage';

export type PendingAchievement = { key: string; title: string; description: string };
export type AchievementScope = { userId: string; profileId: string };
export type AchievementStorage = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;
export type ScopedAchievementBatch = { scopeKey: string; items: PendingAchievement[] };
export type AchievementToastPresentation = { claimId: string; item: PendingAchievement; scopeKey: string };

const STORAGE_KEY = 'talkito:pending-achievements';
const SHOWN_STORAGE_KEY = 'talkito:shown-achievement-toasts';
const LEASE_STORAGE_KEY = 'talkito:achievement-toast-lease';
const userQueues = new Map<string, Promise<void>>();
const shownQueues = new Map<string, Promise<void>>();
let deliveryOwnerSequence = 0;

export async function storePendingAchievements(achievements: PendingAchievement[], scope: AchievementScope, storage: AchievementStorage = AsyncStorage) {
  if (!achievements.length) return;
  await serializeUser(scope.userId, async () => {
    await storage.removeItem(STORAGE_KEY);
    const key = pendingStorageKey(scope);
    const merged = mergeAchievements(parseAchievementQueue(await storage.getItem(key)), achievements);
    await storage.setItem(key, JSON.stringify(merged));
    await rememberPendingProfile(scope, storage);
  });
}

/** Non-destructive read. Summary only consumes keys after the scoped Toast accepts delivery. */
export function readPendingAchievements(scope: AchievementScope, storage: AchievementStorage = AsyncStorage) {
  return serializeUser(scope.userId, async () => {
    await storage.removeItem(STORAGE_KEY);
    return parseAchievementQueue(await storage.getItem(pendingStorageKey(scope)));
  });
}

/** Compatibility helper for non-UI consumers that need an atomic destructive take. */
export function takePendingAchievements(scope: AchievementScope, storage: AchievementStorage = AsyncStorage) {
  return serializeUser(scope.userId, async () => {
    await storage.removeItem(STORAGE_KEY);
    const key = pendingStorageKey(scope);
    const items = parseAchievementQueue(await storage.getItem(key));
    await storage.removeItem(key);
    await forgetPendingProfile(scope, storage);
    return items;
  });
}

export function consumePendingAchievements(achievements: PendingAchievement[], scope: AchievementScope, storage: AchievementStorage = AsyncStorage) {
  const consumed = new Set(achievements.map((item) => item.key));
  if (!consumed.size) return Promise.resolve();
  return serializeUser(scope.userId, async () => {
    const key = pendingStorageKey(scope);
    const remaining = parseAchievementQueue(await storage.getItem(key)).filter((item) => !consumed.has(item.key));
    if (remaining.length) await storage.setItem(key, JSON.stringify(remaining));
    else {
      await storage.removeItem(key);
      await forgetPendingProfile(scope, storage);
    }
  });
}

export function createScopedAchievementConsumer(publish: (batch: ScopedAchievementBatch) => void) {
  let generation = 0;
  return {
    async enter(scope: AchievementScope, storage: AchievementStorage = AsyncStorage) {
      const ownGeneration = ++generation;
      const scopeKey = achievementScopeKey(scope);
      publish({ scopeKey, items: [] });
      const items = await readPendingAchievements(scope, storage);
      if (generation !== ownGeneration) return false;
      publish({ scopeKey, items });
      return true;
    },
    cancel() { generation += 1; },
  };
}

export function createAchievementToastDeliveryController({
  consumePresented,
  leaseMs = 60_000,
  now = Date.now,
  ownerId = `toast-${++deliveryOwnerSequence}`,
  publish,
  storage = AsyncStorage,
}: {
  consumePresented: (item: PendingAchievement) => Promise<unknown> | unknown;
  leaseMs?: number;
  now?: () => number;
  ownerId?: string;
  publish: (presentation: AchievementToastPresentation | null) => void;
  storage?: AchievementStorage;
}) {
  let active: AchievementClaim | null = null;
  const completingClaims = new Set<string>();
  let generation = 0;
  let items: PendingAchievement[] = [];
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let scopeKey = 'anonymous';

  function clearRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = undefined;
  }

  function scheduleRetry(ownGeneration: number, retryAt: number) {
    clearRetry();
    if (generation !== ownGeneration) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (generation !== ownGeneration) return;
      void acquire(ownGeneration).catch(() => scheduleRetry(ownGeneration, now() + 1_000));
    }, Math.max(1, retryAt - now()));
  }

  async function acquire(ownGeneration: number) {
    const claimId = `${ownerId}:${ownGeneration}:${items[0]?.key ?? 'empty'}`;
    const acquired = await claimNextAchievement({
      claimId,
      generation: ownGeneration,
      isActive: () => generation === ownGeneration,
      items,
      leaseMs,
      now,
      ownerId,
      scopeKey,
      storage,
    });
    if (!acquired) return false;
    if ('retryAt' in acquired) {
      scheduleRetry(ownGeneration, acquired.retryAt);
      return false;
    }
    const { claim, recoverPresented } = acquired;
    if (generation !== ownGeneration) {
      await abandonAchievementClaim(claim, storage, now);
      return false;
    }
    clearRetry();
    active = claim;
    if (recoverPresented) return complete(claim, ownGeneration, consumePresented);
    publish({ claimId: claim.claimId, item: claim.item, scopeKey: claim.scopeKey });
    return true;
  }

  async function complete(claim: AchievementClaim, ownGeneration: number, presented?: (item: PendingAchievement) => Promise<unknown> | unknown) {
    if (completingClaims.has(claim.claimId)) return false;
    completingClaims.add(claim.claimId);
    try {
      const committed = await markAchievementPresented(claim, storage);
      if (!committed) {
        if (generation === ownGeneration && active?.claimId === claim.claimId) {
          active = null;
          publish(null);
        }
        return false;
      }
      if (active?.claimId === claim.claimId) active = committed;
      await presented?.(claim.item);
      await finalizeAchievementClaim(committed, storage);
      if (active?.claimId === claim.claimId) active = null;
      if (generation === ownGeneration) {
        publish(null);
        await acquire(ownGeneration);
      }
      return true;
    } finally {
      completingClaims.delete(claim.claimId);
    }
  }

  return {
    async start(nextItems: PendingAchievement[], nextScopeKey = 'anonymous') {
      const previous = active;
      generation += 1;
      const ownGeneration = generation;
      clearRetry();
      active = null;
      items = mergeAchievements(nextItems);
      scopeKey = nextScopeKey;
      publish(null);
      if (previous) void abandonAchievementClaim(previous, storage, now);
      return acquire(ownGeneration);
    },
    async acknowledgeCurrent(expectedClaimId?: string, presented = consumePresented) {
      const claim = active;
      if (!claim || completingClaims.has(claim.claimId) || (expectedClaimId && claim.claimId !== expectedClaimId)) return false;
      return complete(claim, generation, presented);
    },
    async cancel() {
      generation += 1;
      clearRetry();
      const claim = active;
      active = null;
      items = [];
      publish(null);
      if (claim) await abandonAchievementClaim(claim, storage, now);
    },
  };
}

export function clearPendingAchievements(scope: { userId: string; profileId?: string }, storage: AchievementStorage = AsyncStorage) {
  return serializeUser(scope.userId, async () => {
    await storage.removeItem(STORAGE_KEY);
    const indexKey = pendingIndexKey(scope.userId);
    if (scope.profileId) {
      await storage.removeItem(pendingStorageKey({ userId: scope.userId, profileId: scope.profileId }));
      await forgetPendingProfile({ userId: scope.userId, profileId: scope.profileId }, storage);
      return;
    }
    const profiles = parseShownKeys(await storage.getItem(indexKey));
    await Promise.all(profiles.map((profileId) => storage.removeItem(pendingStorageKey({ userId: scope.userId, profileId }))));
    await storage.removeItem(indexKey);
  });
}

export function achievementScopeKey(scope: AchievementScope) { return `${scope.userId}:${scope.profileId}`; }
function pendingStorageKey(scope: AchievementScope) { return `${STORAGE_KEY}:${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.profileId)}`; }
function pendingIndexKey(userId: string) { return `${STORAGE_KEY}:profiles:${encodeURIComponent(userId)}`; }

async function rememberPendingProfile(scope: AchievementScope, storage: AchievementStorage) {
  const key = pendingIndexKey(scope.userId);
  const profiles = parseShownKeys(await storage.getItem(key));
  if (!profiles.includes(scope.profileId)) await storage.setItem(key, JSON.stringify([...profiles, scope.profileId]));
}

async function forgetPendingProfile(scope: AchievementScope, storage: AchievementStorage) {
  const key = pendingIndexKey(scope.userId);
  const profiles = parseShownKeys(await storage.getItem(key)).filter((profileId) => profileId !== scope.profileId);
  if (profiles.length) await storage.setItem(key, JSON.stringify(profiles));
  else await storage.removeItem(key);
}

function serializeUser<T>(userId: string, operation: () => Promise<T>) {
  const key = `user:${userId}`;
  const previous = userQueues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(operation);
  const tail = run.then(() => undefined, () => undefined);
  userQueues.set(key, tail);
  return run.finally(() => { if (userQueues.get(key) === tail) userQueues.delete(key); });
}

function serializeShown<T>(key: string, operation: () => Promise<T>) {
  const previous = shownQueues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(operation);
  const tail = run.then(() => undefined, () => undefined);
  shownQueues.set(key, tail);
  return run.finally(() => { if (shownQueues.get(key) === tail) shownQueues.delete(key); });
}

type AchievementClaimPhase = 'presenting' | 'consume-pending';
type AchievementClaim = { claimId: string; expiresAt: number; generation: number; item: PendingAchievement; ownerId: string; phase: AchievementClaimPhase; scopeKey: string };
type StoredAchievementLease = { claimId: string; expiresAt: number; generation?: number; itemKey: string; ownerId?: string; phase?: AchievementClaimPhase; scopeKey?: string };

function claimNextAchievement({ claimId, generation, isActive, items, leaseMs, now, ownerId, scopeKey, storage }: {
  claimId: string;
  generation: number;
  isActive: () => boolean;
  items: PendingAchievement[];
  leaseMs: number;
  now: () => number;
  ownerId: string;
  scopeKey: string;
  storage: AchievementStorage;
}) {
  return serializeShown(shownStorageKey(scopeKey), async (): Promise<{ claim: AchievementClaim; recoverPresented: boolean } | { retryAt: number } | null> => {
    const shown = new Set(parseShownKeys(await storage.getItem(shownStorageKey(scopeKey))));
    const leaseKey = achievementLeaseStorageKey(scopeKey);
    const lease = parseAchievementLease(await storage.getItem(leaseKey));
    const leasePhase = lease?.phase ?? (lease && shown.has(lease.itemKey) ? 'consume-pending' : 'presenting');
    const leasedItem = lease ? items.find((candidate) => candidate.key === lease.itemKey) : undefined;
    if (lease && leasePhase === 'consume-pending' && leasedItem) {
      if (lease.expiresAt > now()) return { retryAt: lease.expiresAt };
      if (!isActive()) return null;
      const recovery: AchievementClaim = { claimId: `${claimId}:${leasedItem.key}:recovery`, expiresAt: now() + leaseMs, generation, item: leasedItem, ownerId, phase: 'consume-pending', scopeKey };
      await storage.setItem(leaseKey, JSON.stringify(toStoredLease(recovery)));
      if (!shown.has(leasedItem.key)) await storage.setItem(shownStorageKey(scopeKey), JSON.stringify([...shown, leasedItem.key].slice(-100)));
      if (!isActive()) {
        await storage.setItem(leaseKey, JSON.stringify({ ...toStoredLease(recovery), expiresAt: now() - 1 }));
        return null;
      }
      return { claim: recovery, recoverPresented: true };
    }
    if (lease && leasePhase === 'consume-pending' && !leasedItem) await storage.removeItem(leaseKey);
    else if (lease && lease.expiresAt > now()) return { retryAt: lease.expiresAt };
    const item = items.find((candidate) => candidate.key && !shown.has(candidate.key));
    if (!item || !isActive()) return null;
    const claim: AchievementClaim = { claimId: `${claimId}:${item.key}`, expiresAt: now() + leaseMs, generation, item, ownerId, phase: 'presenting', scopeKey };
    await storage.setItem(leaseKey, JSON.stringify(toStoredLease(claim)));
    if (!isActive()) {
      const written = parseAchievementLease(await storage.getItem(leaseKey));
      if (written?.claimId === claim.claimId) await storage.removeItem(leaseKey);
      return null;
    }
    return { claim, recoverPresented: false };
  });
}

function markAchievementPresented(claim: AchievementClaim, storage: AchievementStorage) {
  return serializeShown(shownStorageKey(claim.scopeKey), async () => {
    const leaseKey = achievementLeaseStorageKey(claim.scopeKey);
    const lease = parseAchievementLease(await storage.getItem(leaseKey));
    if (lease?.claimId !== claim.claimId) return false;
    const committed: AchievementClaim = { ...claim, phase: 'consume-pending' };
    // The durable phase is written first so a restart can reconcile consumption even
    // if the process stops before the shown-key write or the pending callback.
    await storage.setItem(leaseKey, JSON.stringify(toStoredLease(committed)));
    const shownKey = shownStorageKey(claim.scopeKey);
    const shown = parseShownKeys(await storage.getItem(shownKey));
    if (!shown.includes(claim.item.key)) await storage.setItem(shownKey, JSON.stringify([...shown, claim.item.key].slice(-100)));
    return committed;
  });
}

function finalizeAchievementClaim(claim: AchievementClaim, storage: AchievementStorage) {
  return releaseAchievementClaim(claim, storage);
}

function releaseAchievementClaim(claim: AchievementClaim, storage: AchievementStorage) {
  return serializeShown(shownStorageKey(claim.scopeKey), async () => {
    const leaseKey = achievementLeaseStorageKey(claim.scopeKey);
    const lease = parseAchievementLease(await storage.getItem(leaseKey));
    if (lease?.claimId === claim.claimId) await storage.removeItem(leaseKey);
  });
}

function abandonAchievementClaim(claim: AchievementClaim, storage: AchievementStorage, now: () => number) {
  return serializeShown(shownStorageKey(claim.scopeKey), async () => {
    const leaseKey = achievementLeaseStorageKey(claim.scopeKey);
    const lease = parseAchievementLease(await storage.getItem(leaseKey));
    if (lease?.claimId !== claim.claimId) return;
    const shown = new Set(parseShownKeys(await storage.getItem(shownStorageKey(claim.scopeKey))));
    const phase = lease.phase ?? (shown.has(lease.itemKey) ? 'consume-pending' : 'presenting');
    if (phase === 'consume-pending') await storage.setItem(leaseKey, JSON.stringify({ ...lease, expiresAt: now() - 1, phase }));
    else await storage.removeItem(leaseKey);
  });
}

function toStoredLease(claim: AchievementClaim): StoredAchievementLease {
  return { claimId: claim.claimId, expiresAt: claim.expiresAt, generation: claim.generation, itemKey: claim.item.key, ownerId: claim.ownerId, phase: claim.phase, scopeKey: claim.scopeKey };
}

function shownStorageKey(scopeKey: string) { return `${SHOWN_STORAGE_KEY}:${scopeKey}`; }
function achievementLeaseStorageKey(scopeKey: string) { return `${LEASE_STORAGE_KEY}:${encodeURIComponent(scopeKey)}`; }

function parseAchievementLease(raw: string | null): StoredAchievementLease | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredAchievementLease>;
    const phase = value.phase === 'presenting' || value.phase === 'consume-pending' ? value.phase : undefined;
    return typeof value.claimId === 'string' && typeof value.expiresAt === 'number' && typeof value.itemKey === 'string'
      ? { claimId: value.claimId, expiresAt: value.expiresAt, generation: typeof value.generation === 'number' ? value.generation : undefined, itemKey: value.itemKey, ownerId: typeof value.ownerId === 'string' ? value.ownerId : undefined, phase, scopeKey: typeof value.scopeKey === 'string' ? value.scopeKey : undefined }
      : null;
  } catch { return null; }
}

function mergeAchievements(...groups: PendingAchievement[][]) {
  const merged: PendingAchievement[] = [];
  const seen = new Set<string>();
  for (const achievement of groups.flat()) {
    if (!achievement?.key || seen.has(achievement.key)) continue;
    seen.add(achievement.key);
    merged.push(achievement);
  }
  return merged;
}

function parseAchievementQueue(raw: string | null): PendingAchievement[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is PendingAchievement => Boolean(item && typeof item === 'object' && typeof (item as PendingAchievement).key === 'string')) : [];
  } catch { return []; }
}

function parseShownKeys(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
  } catch { return []; }
}
