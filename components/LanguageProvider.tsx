"use client";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { interfaceLocaleFor, normalizeNativeLanguage, localizeLanguageApiError, translateUi, type NativeLanguageCode, type InterfaceLocale, type UiMessageKey, type UiTranslationArgs } from '@talkito/contracts';

type UiTranslator = <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => string;
type UiLanguage = { nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number; userId: string | null; locale: InterfaceLocale; t: UiTranslator };
const LanguageContext = createContext<UiLanguage | null>(null);
export function LanguageProvider({ children, nativeLanguageCode: accountNativeLanguage, languageSettingsVersion, userId = null }: { children: ReactNode; nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number; userId?: string | null }) {
  const [anonymousLanguage, setAnonymousLanguage] = useState(accountNativeLanguage);
  useEffect(() => {
    if (userId || document.cookie.split(';').some(cookie => cookie.trim().startsWith('talkito-ui-language='))) return;
    const suggestion = normalizeNativeLanguage(navigator.language);
    setAnonymousLanguage(suggestion);
    document.cookie = `talkito-ui-language=${suggestion}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }, [userId]);
  const nativeLanguageCode = userId ? accountNativeLanguage : anonymousLanguage;
  const locale = interfaceLocaleFor(nativeLanguageCode);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const value = useMemo<UiLanguage>(() => ({ nativeLanguageCode, languageSettingsVersion, userId, locale,
    t: <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => translateUi(locale, key, ...args),
  }), [nativeLanguageCode, languageSettingsVersion, userId, locale]);
  return <LanguageContext.Provider value={value}><Fragment key={`${userId ?? 'anonymous'}:${nativeLanguageCode}:${languageSettingsVersion}`}>{children}</Fragment></LanguageContext.Provider>;
}
export function useUiLanguage() {
  const language = useContext(LanguageContext);
  if (!language) throw new Error('LanguageProvider is missing');
  return language;
}
export function useLearningFetch() {
  const { locale, nativeLanguageCode, languageSettingsVersion } = useUiLanguage();
  return useCallback((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('X-Talkito-Learning-Contract', '2');
    if (!headers.has('X-Talkito-Language-Settings-Version')) headers.set('X-Talkito-Language-Settings-Version', String(languageSettingsVersion));
    headers.set('X-Talkito-Interface-Locale', locale);
    return globalThis.fetch(input, { ...init, headers }).then(async response => {
      if (response.ok || !response.headers.get('content-type')?.includes('application/json')) return response;
      let payload: { code?: string; error?: string };
      try { payload = await response.clone().json(); } catch { return response; }
      if (typeof payload.error !== 'string') return response;
      const error = localizeLanguageApiError(payload.code, payload.error, nativeLanguageCode);
      if (error === payload.error) return response;
      const responseHeaders = new Headers(response.headers);
      responseHeaders.delete('content-length');
      return new Response(JSON.stringify({ ...payload, error }), { status: response.status, statusText: response.statusText, headers: responseHeaders });
    });
  }, [locale, nativeLanguageCode, languageSettingsVersion]);
}
