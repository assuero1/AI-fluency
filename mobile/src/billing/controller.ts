import type { CustomerInfo, PurchasesOffering, PurchasesPackage } from 'react-native-purchases';
import type { BillingMode } from './config';
import { billingErrorMessage, isRegularOffering } from './policy';

export type BillingAdapter = {
  prepare: (userId: string) => Promise<BillingMode>;
  getCustomerInfo: () => Promise<CustomerInfo>;
  getOffering: () => Promise<PurchasesOffering | null>;
  buy: (item: PurchasesPackage) => Promise<CustomerInfo>;
  restore: () => Promise<CustomerInfo>;
  listen: (listener: (info: CustomerInfo) => void) => () => void;
  presentPaywall: (offering: PurchasesOffering) => Promise<string>;
  presentCustomerCenter: () => Promise<void>;
  logOut: () => Promise<void>;
};
export type BillingSnapshot = {
  userId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  mode: BillingMode | null;
  customerInfo: CustomerInfo | null;
  offering: PurchasesOffering | null;
  busy: 'purchase' | 'restore' | 'paywall' | 'manage' | 'refresh' | null;
  error: string | null;
};
export type BillingActionResult = { status: 'success' | 'cancelled' | 'pending' | 'error' | 'unavailable' | 'busy' | 'stale'; message?: string };
const empty = (userId: string | null = null): BillingSnapshot => ({ userId, status: userId ? 'loading' : 'idle', mode: null, customerInfo: null, offering: null, busy: null, error: null });
const stale = Symbol('stale-billing-account');

export function createBillingController(adapter: BillingAdapter) {
  let snapshot = empty();
  let generation = 0;
  let nativeQueue = Promise.resolve();
  let removeListener: (() => void) | null = null;
  const subscribers = new Set<() => void>();
  function publish(patch: Partial<BillingSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    subscribers.forEach((listener) => listener());
  }
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = nativeQueue.then(task);
    nativeQueue = result.then(() => undefined, () => undefined);
    return result;
  }
  function assertCurrent(epoch: number) {
    if (epoch !== generation) throw stale;
  }
  async function load(epoch: number) {
    const [customer, catalog] = await Promise.allSettled([adapter.getCustomerInfo(), adapter.getOffering()]);
    assertCurrent(epoch);
    publish({
      status: customer.status === 'fulfilled' ? 'ready' : 'error',
      ...(customer.status === 'fulfilled' ? { customerInfo: customer.value } : {}),
      offering: catalog.status === 'fulfilled' ? catalog.value : null,
      error: customer.status === 'rejected' ? billingErrorMessage(customer.reason)
        : catalog.status === 'rejected' ? billingErrorMessage(catalog.reason) : null,
    });
  }
  async function setUserId(userId: string | null, force = false): Promise<void> {
    if (!force && snapshot.userId === userId && snapshot.status !== 'error') return;
    const epoch = ++generation;
    removeListener?.(); removeListener = null;
    snapshot = empty(userId);
    subscribers.forEach((listener) => listener());
    await enqueue(async () => {
      if (epoch !== generation) return;
      try {
        if (!userId) { await adapter.logOut(); return; }
        const mode = await adapter.prepare(userId);
        assertCurrent(epoch);
        publish({ mode });
        removeListener = adapter.listen((customerInfo) => {
          if (epoch === generation) publish({ customerInfo });
        });
        await load(epoch);
      } catch (error) {
        if (epoch === generation && userId) publish({ status: 'error', error: billingErrorMessage(error) });
        // A provider/network failure must not prevent the Supabase logout.
      }
    });
  }
  async function run(kind: NonNullable<BillingSnapshot['busy']>, task: (epoch: number) => Promise<BillingActionResult>): Promise<BillingActionResult> {
    if (snapshot.busy) return { status: 'busy' };
    if (!snapshot.userId || snapshot.status === 'loading') return { status: 'unavailable', message: 'Entre na sua conta e aguarde a verificação da assinatura.' };
    const epoch = generation;
    publish({ busy: kind, error: null });
    return enqueue(async () => {
      try {
        assertCurrent(epoch);
        const result = await task(epoch);
        assertCurrent(epoch);
        return result;
      } catch (error) {
        if (error === stale || epoch !== generation) return { status: 'stale' };
        const message = billingErrorMessage(error);
        if (!message) return { status: 'cancelled' };
        publish({ error: message });
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
        return { status: code === '20' ? 'pending' : 'error', message };
      } finally {
        if (epoch === generation) publish({ busy: null });
      }
    });
  }
  function checkoutAvailability(): BillingActionResult | null {
    // Phase 3 will replace this guard with authenticated server authorization.
    // Until then only Test Store can initiate a transaction; no real user is charged.
    if (snapshot.mode !== 'test' || snapshot.status !== 'ready' || !isRegularOffering(snapshot.offering)) {
      return { status: 'unavailable', message: 'As assinaturas ainda não estão disponíveis. Tente novamente mais tarde.' };
    }
    return null;
  }
  function storeCheckoutAvailability(): BillingActionResult | null {
    // Customer Center can also sell retention offers. It must share the future
    // authenticated server gate with ordinary purchases and paywalls.
    return { status: 'unavailable', message: 'A central da assinatura ainda não está disponível. Use Gerenciar na loja.' };
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { subscribers.add(listener); return () => { subscribers.delete(listener); }; },
    setUserId,
    refresh: async () => {
      if (snapshot.status === 'error') { await setUserId(snapshot.userId, true); return; }
      await run('refresh', async (epoch) => { await load(epoch); return { status: 'success' }; });
    },
    purchase: async (item: PurchasesPackage) => {
      const unavailable = checkoutAvailability();
      if (unavailable) return unavailable;
      if (!snapshot.offering?.availablePackages.includes(item)) return { status: 'unavailable' as const };
      return run('purchase', async (epoch) => {
        const customerInfo = await adapter.buy(item);
        assertCurrent(epoch);
        publish({ customerInfo });
        return { status: 'success' };
      });
    },
    restore: () => run('restore', async (epoch) => {
      if (!snapshot.mode) return { status: 'unavailable', message: 'As assinaturas ainda não estão disponíveis.' };
      const customerInfo = await adapter.restore();
      assertCurrent(epoch);
      publish({ customerInfo });
      return { status: 'success' };
    }),
    presentPaywall: async () => {
      const unavailable = checkoutAvailability();
      if (unavailable) return unavailable;
      const offering = snapshot.offering!;
      return run('paywall', async (epoch) => {
        const result = await adapter.presentPaywall(offering);
        assertCurrent(epoch);
        if (result === 'CANCELLED' || result === 'NOT_PRESENTED') return { status: 'cancelled' };
        if (result === 'ERROR') throw new Error('paywall');
        const customerInfo = await adapter.getCustomerInfo();
        assertCurrent(epoch);
        publish({ customerInfo });
        return { status: 'success' };
      });
    },
    presentCustomerCenter: () => run('manage', async (epoch) => {
      if (snapshot.mode !== 'store') return { status: 'unavailable', message: 'O gerenciamento pela loja estará disponível na versão conectada ao Google Play.' };
      const unavailable = storeCheckoutAvailability();
      if (unavailable) return unavailable;
      await adapter.presentCustomerCenter();
      assertCurrent(epoch);
      const customerInfo = await adapter.getCustomerInfo();
      assertCurrent(epoch);
      publish({ customerInfo });
      return { status: 'success' };
    }),
  };
}
