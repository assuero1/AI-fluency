import { Platform } from 'react-native';
import Purchases, { LOG_LEVEL } from 'react-native-purchases';
import Constants from 'expo-constants';
import RevenueCatUI from 'react-native-purchases-ui';

import { resolveBillingConfiguration } from './config';
import { createBillingController } from './controller';

export type PurchasesProbeResult =
  | { status: 'ready'; platform: 'ios' | 'android' }
  | { status: 'unsupported' }
  | { status: 'missing-key'; platform: 'ios' | 'android' };

function configuration() {
  return resolveBillingConfiguration({
    platform: Platform.OS,
    debug: __DEV__,
    variant: Constants.expoConfig?.extra?.appVariant,
    testKey: process.env.EXPO_PUBLIC_REVENUECAT_TEST_API_KEY,
    androidKey: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY,
    iosKey: process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY,
  });
}

let configuredApiKey: string | null = null;

export const billingController = createBillingController({
  async prepare(userId) {
    const config = configuration();
    if (config.status !== 'ready') throw { code: '23' };
    if (!(await Purchases.isConfigured())) {
      await Purchases.setLogLevel(LOG_LEVEL.WARN);
      Purchases.configure({ apiKey: config.apiKey, appUserID: userId, preferredUILocaleOverride: 'pt-BR' });
      configuredApiKey = config.apiKey;
    } else if (configuredApiKey !== config.apiKey) {
      // Hot reload must not label an existing real-store SDK instance as Test Store.
      // Restart the native app after changing its key or this module.
      throw { code: '23' };
    } else if ((await Purchases.getAppUserID()) !== userId) {
      await Purchases.logIn(userId);
    }
    return config.mode;
  },
  getCustomerInfo: () => Purchases.getCustomerInfo(),
  getOffering: async () => (await Purchases.getOfferings()).all.talkito_premium ?? null,
  buy: async (item) => (await Purchases.purchasePackage(item)).customerInfo,
  restore: () => Purchases.restorePurchases(),
  listen(listener) {
    Purchases.addCustomerInfoUpdateListener(listener);
    return () => { Purchases.removeCustomerInfoUpdateListener(listener); };
  },
  presentPaywall: (offering) => RevenueCatUI.presentPaywall({ offering, displayCloseButton: true }),
  presentCustomerCenter: () => RevenueCatUI.presentCustomerCenter(),
  async logOut() {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    if (!(await Purchases.isConfigured()) || await Purchases.isAnonymous()) return;
    await Purchases.logOut();
  },
});

export async function initializePurchases(appUserId?: string): Promise<PurchasesProbeResult> {
  const config = configuration();
  if (config.status === 'unsupported') return { status: 'unsupported' };
  if (config.status !== 'ready') return { status: 'missing-key', platform: Platform.OS as 'ios' | 'android' };
  if (!appUserId) throw new Error('Entre na sua conta antes de verificar as compras.');
  await billingController.setUserId(appUserId);
  if (billingController.getSnapshot().status === 'error') throw new Error(billingController.getSnapshot().error ?? 'Não foi possível verificar as compras.');
  return { status: 'ready', platform: config.platform };
}

export async function resetPurchasesIdentity(): Promise<void> {
  await billingController.setUserId(null);
}
