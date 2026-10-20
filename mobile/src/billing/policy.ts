import type { CustomerInfo, PurchasesOffering } from 'react-native-purchases';

export const PREMIUM_ENTITLEMENT_ID = 'talkito_pro';
// This is a display hint from the SDK. Server-side authorization remains separate.
export function getPremiumEntitlement(info: CustomerInfo | null) {
  const entitlement = info?.entitlements.active[PREMIUM_ENTITLEMENT_ID];
  return entitlement?.isActive ? entitlement : null;
}

export function isRegularOffering(offering: PurchasesOffering | null): boolean {
  if (!offering || offering.availablePackages.length !== 2) return false;
  const packages = offering.availablePackages;
  const monthly = packages.find((item) => item.packageType === 'MONTHLY');
  const annual = packages.find((item) => item.packageType === 'ANNUAL');
  if (!monthly || !annual) return false;
  return packages.every((item) => {
    const period = item.packageType === 'MONTHLY' ? 'P1M' : 'P1Y';
    return item.product.subscriptionPeriod === period && !item.product.introPrice
      && (!item.product.defaultOption || item.product.defaultOption.isBasePlan);
  });
}

export function billingErrorMessage(error: unknown): string | null {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (code === '1') return null;
  if (code === '20') return 'Pagamento pendente. Aguarde a confirmação da loja antes de tentar novamente.';
  if (code === '10' || code === '35' || code === '32') return 'Não foi possível verificar a assinatura. Confira sua conexão e tente novamente.';
  if (code === '6') return 'Esta assinatura já foi comprada. Use Restaurar compras para verificar seu acesso.';
  if (code === '7' || code === '13') return 'Esta compra está vinculada a outra conta. Entre na conta usada na compra.';
  if (code === '5' || code === '11' || code === '23') return 'As assinaturas ainda não estão disponíveis. Tente novamente mais tarde.';
  return 'Não foi possível concluir a operação. Tente novamente.';
}
