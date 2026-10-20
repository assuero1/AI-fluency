import type { NativeLanguageCode } from '../languages';
import { interfaceLocaleFor } from '../languages';
import { uiCatalogs, translateUi } from './index';
const languageErrorKeys = {
  same_native_and_target: 'error.same_native_and_target',
  client_update_required: 'error.client_update_required',
  language_settings_conflict: 'error.language_settings_conflict',
  translation_unavailable: 'error.translation_unavailable',
  native_language_unavailable: 'error.native_language_unavailable',
  sense_comparison_unavailable: 'error.sense_comparison_unavailable',
} as const;
export function localizeLanguageApiError(code: string | undefined, fallback: string, native: NativeLanguageCode) {
  const key = code && Object.hasOwn(languageErrorKeys, code) ? languageErrorKeys[code as keyof typeof languageErrorKeys] : undefined;
  if (key) return translateUi(interfaceLocaleFor(native), key);
  // Only exact static UI strings are eligible; no generated content or placeholders.
  const entry = Object.entries(uiCatalogs['pt-BR']).find(([, message]) => typeof message === 'string' && !/\{\w+\}/.test(message) && message === fallback);
  if (!entry) return fallback;
  const catalog = uiCatalogs[native];
  const translated = catalog[entry[0] as keyof typeof catalog];
  return typeof translated === 'string' ? translated : fallback;

}
