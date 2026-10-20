import 'server-only';
import { translateUi, type UiMessageKey, type UiTranslationArgs } from '@talkito/contracts';
import { getRequestUiLocale } from '@/lib/i18n/request';

export async function getServerUi() {
  const locale = await getRequestUiLocale();
  return {
    locale,
    t: <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => translateUi(locale, key, ...args),
  };
}
