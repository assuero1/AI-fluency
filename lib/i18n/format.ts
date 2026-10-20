import type { InterfaceLocale } from '@talkito/contracts';
export function formatNumber(value: number, locale: InterfaceLocale, options?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(locale, options).format(value);
}
export function formatDate(value: Date | number, locale: InterfaceLocale, options?: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(locale, options).format(value);
}
