import { describe, expect, it, vi } from 'vitest';
import type { CustomerInfo, PurchasesOffering, PurchasesPackage } from 'react-native-purchases';
import { resolveBillingConfiguration } from '../../mobile/src/billing/config';
import { billingErrorMessage, getPremiumEntitlement, isRegularOffering } from '../../mobile/src/billing/policy';
import { createBillingController, type BillingAdapter } from '../../mobile/src/billing/controller';

const monthly = { identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'monthly', subscriptionPeriod: 'P1M', introPrice: null, defaultOption: null } } as PurchasesPackage;
const annual = { identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'yearly', subscriptionPeriod: 'P1Y', introPrice: null, defaultOption: null } } as PurchasesPackage;
const offering = { identifier: 'default', availablePackages: [monthly, annual], monthly, annual } as PurchasesOffering;
function info(active = false): CustomerInfo {
  return { entitlements: { active: active ? { talkito_pro: { identifier: 'talkito_pro', isActive: true, willRenew: false } } : {} } } as unknown as CustomerInfo;
}
function fixture() {
  const listeners: ((value: CustomerInfo) => void)[] = [];
  const adapter = {
    prepare: vi.fn(async () => 'test' as const),
    getCustomerInfo: vi.fn(async () => info()),
    getOffering: vi.fn(async () => offering),
    buy: vi.fn(async () => info(true)),
    restore: vi.fn(async () => info(true)),
    presentPaywall: vi.fn(async () => 'PURCHASED'),
    presentCustomerCenter: vi.fn(async () => undefined),
    logOut: vi.fn(async () => undefined),
    listen: vi.fn((listener: (value: CustomerInfo) => void) => { listeners.push(listener); return vi.fn(); }),
  } satisfies BillingAdapter;
  return { adapter, listeners, controller: createBillingController(adapter) };
}

describe('RevenueCat configuration', () => {
  it('uses the test key only in a debug build outside production', () => {
    expect(resolveBillingConfiguration({ platform: 'android', debug: true, variant: 'development', testKey: 'test_demo' })).toEqual({ status: 'ready', mode: 'test', apiKey: 'test_demo', platform: 'android' });
    expect(resolveBillingConfiguration({ platform: 'android', debug: false, variant: 'preview', testKey: 'test_demo' }).status).toBe('missing-key');
    expect(resolveBillingConfiguration({ platform: 'android', debug: true, variant: 'production', testKey: 'test_demo' }).status).toBe('missing-key');
  });
  it('rejects test keys and mismatched platforms in real store slots', () => {
    expect(resolveBillingConfiguration({ platform: 'android', debug: false, androidKey: 'test_demo' }).status).toBe('invalid-key');
    expect(resolveBillingConfiguration({ platform: 'android', debug: true, androidKey: 'appl_demo' }).status).toBe('invalid-key');
    expect(resolveBillingConfiguration({ platform: 'web', debug: true, testKey: 'test_demo' }).status).toBe('unsupported');
  });
  it('selects Google Play for release builds even with a local test key', () => {
    expect(resolveBillingConfiguration({ platform: 'android', debug: false, androidKey: 'goog_demo', testKey: 'test_demo' }).mode).toBe('store');
  });
});

describe('billing policy', () => {
  it('uses active talkito_pro even when renewal was canceled', () => {
    expect(getPremiumEntitlement(info(true))?.isActive).toBe(true);
    expect(getPremiumEntitlement(info())).toBeNull();
  });
  it('rejects lifetime, missing plans, and trials in the regular paywall', () => {
    expect(isRegularOffering(offering)).toBe(true);
    expect(isRegularOffering({ ...offering, availablePackages: [monthly] })).toBe(false);
    expect(isRegularOffering({ ...offering, availablePackages: [monthly, annual, { ...monthly, packageType: 'LIFETIME' } as PurchasesPackage] })).toBe(false);
    expect(isRegularOffering({ ...offering, availablePackages: [{ ...monthly, product: { ...monthly.product, introPrice: { price: 0 } } } as PurchasesPackage, annual] })).toBe(false);
  });
  it('handles pending, canceled, and network errors without leaking SDK messages', () => {
    expect(billingErrorMessage({ code: '20' })).toContain('pendente');
    expect(billingErrorMessage({ code: '1' })).toBeNull();
    expect(billingErrorMessage({ code: '10', message: 'sensitive native log' })).toContain('conexão');
  });
});

describe('account-scoped billing controller', () => {
  it('initializes with the authenticated ID and updates from CustomerInfo', async () => {
    const { controller, adapter, listeners } = fixture();
    await controller.setUserId('account-a');
    expect(adapter.prepare).toHaveBeenCalledWith('account-a');
    expect(controller.getSnapshot().status).toBe('ready');
    listeners[0](info(true));
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)?.isActive).toBe(true);
  });
  it('does not reinitialize for language changes or token refresh on the same account', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    await controller.setUserId('account-a');
    expect(adapter.prepare).toHaveBeenCalledTimes(1);
  });
  it('clears state immediately on logout and ignores the previous listener', async () => {
    const { controller, listeners } = fixture();
    await controller.setUserId('account-a');
    listeners[0](info(true));
    const logout = controller.setUserId(null);
    expect(controller.getSnapshot().customerInfo).toBeNull();
    listeners[0](info(true));
    await logout;
    expect(controller.getSnapshot().userId).toBeNull();
    expect(controller.getSnapshot().customerInfo).toBeNull();
  });
  it('discards a purchase result when the authenticated account changes mid-checkout', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    let complete!: (value: CustomerInfo) => void;
    adapter.buy.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const purchase = controller.purchase(monthly);
    await vi.waitFor(() => expect(adapter.buy).toHaveBeenCalledTimes(1));
    const switchAccount = controller.setUserId('account-b');
    expect(controller.getSnapshot().customerInfo).toBeNull();
    complete(info(true));
    expect((await purchase).status).toBe('stale');
    await switchAccount;
    expect(controller.getSnapshot().userId).toBe('account-b');
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)).toBeNull();
  });
  it('blocks concurrent purchase/restore actions rather than opening two checkouts', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    let complete!: (value: CustomerInfo) => void;
    adapter.buy.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const purchase = controller.purchase(monthly);
    expect((await controller.restore()).status).toBe('busy');
    complete(info(true));
    await purchase;
    expect(adapter.restore).not.toHaveBeenCalled();
  });
  it('preserves confirmed info when fetching offerings fails and permits restore', async () => {
    const { controller, adapter } = fixture();
    adapter.getCustomerInfo.mockResolvedValue(info(true));
    adapter.getOffering.mockRejectedValue({ code: '10' });
    await controller.setUserId('account-a');
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)).not.toBeNull();
    expect(controller.getSnapshot().offering).toBeNull();
    expect((await controller.restore()).status).toBe('success');
  });
  it('never enables real charges before server authorization is integrated', async () => {
    const { controller, adapter } = fixture();
    adapter.prepare.mockResolvedValue('store' as never);
    await controller.setUserId('account-a');
    expect((await controller.purchase(monthly)).status).toBe('unavailable');
    expect((await controller.presentPaywall()).status).toBe('unavailable');
    expect(adapter.buy).not.toHaveBeenCalled();
    expect(adapter.presentPaywall).not.toHaveBeenCalled();
  });
  it('blocks Customer Center until server authorization exists because it can sell offers', async () => {
    const { controller, adapter } = fixture();
    adapter.prepare.mockResolvedValue('store' as never);
    await controller.setUserId('account-a');
    expect((await controller.presentCustomerCenter()).status).toBe('unavailable');
    expect(adapter.presentCustomerCenter).not.toHaveBeenCalled();
  });
  it('refreshes CustomerInfo after a native paywall and handles its cancellation', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    adapter.getCustomerInfo.mockResolvedValue(info(true));
    expect((await controller.presentPaywall()).status).toBe('success');
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)).not.toBeNull();
    adapter.presentPaywall.mockResolvedValue('CANCELLED');
    expect((await controller.presentPaywall()).status).toBe('cancelled');
  });
  it('does not grant a new entitlement for pending or canceled transactions', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    adapter.buy.mockRejectedValueOnce({ code: '20' });
    expect((await controller.purchase(monthly)).status).toBe('pending');
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)).toBeNull();
    adapter.buy.mockRejectedValueOnce({ code: '1' });
    expect((await controller.purchase(monthly)).status).toBe('cancelled');
    expect(controller.getSnapshot().error).toBeNull();
  });
  it('keeps previously confirmed info on a network failure and retries safely', async () => {
    const { controller, adapter } = fixture();
    adapter.getCustomerInfo.mockResolvedValue(info(true));
    await controller.setUserId('account-a');
    adapter.getCustomerInfo.mockRejectedValueOnce({ code: '10' });
    await controller.refresh();
    expect(controller.getSnapshot().status).toBe('error');
    expect(getPremiumEntitlement(controller.getSnapshot().customerInfo)).not.toBeNull();
    expect((await controller.purchase(monthly)).status).toBe('unavailable');
    await controller.refresh();
    expect(controller.getSnapshot().status).toBe('ready');
  });
  it('does not block local logout when RevenueCat logout fails', async () => {
    const { controller, adapter } = fixture();
    await controller.setUserId('account-a');
    adapter.logOut.mockRejectedValueOnce({ code: '10' });
    await expect(controller.setUserId(null)).resolves.toBeUndefined();
    expect(controller.getSnapshot().customerInfo).toBeNull();
    await controller.setUserId('account-b');
    expect(controller.getSnapshot().userId).toBe('account-b');
  });
});
