import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PurchasesPackage } from 'react-native-purchases';

import { useLearningSession } from '@/auth/learning-session';
import { billingController } from '@/billing/purchases';
import { useBilling } from '@/billing/use-billing';
import type { BillingActionResult } from '@/billing/controller';
import { getPremiumEntitlement, isRegularOffering } from '@/billing/policy';
import { ActionButton } from '@/components/ActionButton';
import { AppText as Text } from '@/components/AppText';
import { colors, radii } from '@/theme/tokens';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export function SubscriptionScreen() {
  const { t, locale } = useUiLanguage();
  const { session } = useLearningSession();
  const billing = useBilling();
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const entitlement = getPremiumEntitlement(billing.customerInfo);
  const validOffering = isRegularOffering(billing.offering);
  const canBuy = billing.mode === 'test' && validOffering && billing.status === 'ready' && !billing.busy;
  const packages = validOffering ? billing.offering!.availablePackages : [];
  const renewalDate = entitlement?.expirationDate && Number.isFinite(Date.parse(entitlement.expirationDate))
    ? new Date(entitlement.expirationDate).toLocaleDateString(locale) : null;

  async function perform(action: () => Promise<BillingActionResult>, kind: 'buy' | 'restore' | 'manage') {
    setNotice(null);
    const result = await action();
    if (!mounted.current || result.status === 'stale') return;
    if (result.message) { setNotice(localizeBillingMessage(result.message, t)); return; }
    if (result.status === 'success') {
      const active = getPremiumEntitlement(billingController.getSnapshot().customerInfo);
      setNotice(kind === 'manage' ? t('ma.subscription.updated') : active
        ? billing.mode === 'test' ? t('ma.subscription.testConfirmed') : t('ma.subscription.storeFound')
        : kind === 'restore' ? t('ma.subscription.noneFound') : t('ma.subscription.purchaseReceived'));
    }
  }

  async function openStoreManagement() {
    setNotice(null);
    // Never use an arbitrary URL returned by a cached provider response.
    const url = Platform.OS === 'android' ? 'https://play.google.com/store/account/subscriptions' : 'https://apps.apple.com/account/subscriptions';
    try { await Linking.openURL(url); }
    catch { if (mounted.current) setNotice(t('ma.subscription.storeOpenFailed')); }
  }

  if (session === null) return <Redirect href="/" />;
  return <SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.content}>
      <ActionButton compact label={t('common.back')} variant="outline" onPress={() => router.canGoBack() ? router.back() : router.replace('/profile')} />
      <View style={styles.hero}>
        <Text accessibilityRole="header" style={styles.title}>Talkito Premium</Text>
        <Text style={styles.body}>{t('ma.subscription.tagline')}</Text>
      </View>
      {billing.mode === 'test' ? <Text accessibilityLiveRegion="polite" style={styles.test}>{t('ma.subscription.testNotice')}</Text> : null}
      {session === undefined || billing.status === 'loading' ? <View style={styles.loading}><ActivityIndicator color={colors.brandDeep} /><Text style={styles.body}>{t('ma.subscription.checking')}</Text></View> : null}
      {entitlement ? <View style={styles.card}>
        <Text style={styles.heading}>{billing.mode === 'test' ? t('ma.subscription.testActive') : t('ma.subscription.active')}</Text>
        {renewalDate ? <Text style={styles.body}>{t(entitlement.willRenew ? 'ma.subscription.nextRenewal' : 'ma.subscription.validUntil', { date: renewalDate })}</Text> : <Text style={styles.body}>{t('ma.subscription.noExpiration')}</Text>}
      </View> : null}
      {!entitlement && packages.map((item: PurchasesPackage) => <View key={item.identifier} style={styles.card}>
        <Text style={styles.heading}>{item.packageType === 'ANNUAL' ? t('ma.subscription.annual') : t('ma.subscription.monthly')}</Text>
        <Text style={styles.price}>{item.product.priceString}<Text style={styles.body}>{item.packageType === 'ANNUAL' ? t('ma.subscription.perYear') : t('ma.subscription.perMonth')}</Text></Text>
        <Text style={styles.body}>{t('ma.subscription.renewalDisclosure')}</Text>
        <ActionButton label={item.packageType === 'ANNUAL' ? t('ma.subscription.buyAnnual') : t('ma.subscription.buyMonthly')} disabled={!canBuy} busy={billing.busy === 'purchase'} onPress={() => void perform(() => billingController.purchase(item), 'buy')} />
      </View>)}
      {!entitlement && canBuy ? <ActionButton label={t('ma.subscription.viewOffer')} variant="outline" onPress={() => void perform(() => billingController.presentPaywall(), 'buy')} /> : null}
      {!entitlement && billing.status !== 'loading' && !canBuy ? <Text style={styles.body}>{t('ma.subscription.unavailable')}</Text> : null}
      {billing.error ? <Text accessibilityRole="alert" style={styles.error}>{localizeBillingMessage(billing.error, t)}</Text> : null}
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text> : null}
      <ActionButton label={t('ma.subscription.refresh')} variant="outline" busy={billing.busy === 'refresh'} disabled={Boolean(billing.busy) || !session} onPress={() => void billingController.refresh()} />
      <ActionButton label={t('ma.subscription.restore')} variant="outline" busy={billing.busy === 'restore'} disabled={Boolean(billing.busy) || !billing.mode} onPress={() => void perform(() => billingController.restore(), 'restore')} />
      {billing.mode === 'store' ? <>
        <ActionButton label={t('ma.subscription.manage')} variant="outline" disabled={Boolean(billing.busy)} onPress={() => void openStoreManagement()} />
      </> : null}
      <Text style={styles.footer}>{t('ma.subscription.footer')}</Text>
    </ScrollView>
  </SafeAreaView>;
}

function localizeBillingMessage(message: string, t: ReturnType<typeof useUiLanguage>['t']) {
  switch (message) {
    case 'Entre na sua conta e aguarde a verificação da assinatura.': return t('ma.subscription.waitAccount');
    case 'As assinaturas ainda não estão disponíveis. Tente novamente mais tarde.': return t('ma.subscription.later');
    case 'A central da assinatura ainda não está disponível. Use Gerenciar na loja.': return t('ma.subscription.centerUnavailable');
    case 'As assinaturas ainda não estão disponíveis.': return t('ma.subscription.shortUnavailable');
    case 'O gerenciamento pela loja estará disponível na versão conectada ao Google Play.': return t('ma.subscription.manageStoreVersion');
    case 'Pagamento pendente. Aguarde a confirmação da loja antes de tentar novamente.': return t('ma.subscription.pending');
    case 'Não foi possível verificar a assinatura. Confira sua conexão e tente novamente.': return t('ma.subscription.verifyFailed');
    case 'Esta assinatura já foi comprada. Use Restaurar compras para verificar seu acesso.': return t('ma.subscription.alreadyPurchased');
    case 'Esta compra está vinculada a outra conta. Entre na conta usada na compra.': return t('ma.subscription.otherAccount');
    case 'Não foi possível concluir a operação. Tente novamente.': return t('ma.subscription.operationFailed');
    default: return message;
  }
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 22, gap: 18, paddingBottom: 36 },
  hero: { gap: 12 },
  title: { color: colors.text, fontSize: 30, fontWeight: '900' },
  heading: { color: colors.text, fontSize: 20, fontWeight: '800' },
  body: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  price: { color: colors.text, fontSize: 28, fontWeight: '900' },
  card: { gap: 14, padding: 20, backgroundColor: colors.surface, borderRadius: radii.large, borderWidth: 1, borderColor: colors.line },
  test: { padding: 14, backgroundColor: colors.sunSoft, color: colors.sunText, fontSize: 14, lineHeight: 21, borderRadius: radii.medium },
  error: { color: colors.dangerText, fontSize: 15, lineHeight: 23 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  footer: { color: colors.muted, fontSize: 13, lineHeight: 20 },
});
