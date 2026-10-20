import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { interfaceLocaleFor, normalizeNativeLanguage, translateUi, type NativeLanguageCode, type InterfaceLocale, type UiMessageKey, type UiTranslationArgs } from '@talkito/contracts';
import { useLearningSession } from '@/auth/learning-session';
import { createUiLanguageStorage } from './storage';

const storage = createUiLanguageStorage(AsyncStorage);
type UiTranslator = <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => string;
type UiLanguage = { nativeLanguageCode: NativeLanguageCode; locale: InterfaceLocale; t: UiTranslator };
const UiLanguageContext = createContext<UiLanguage | null>(null);
export function LanguageProvider({ children }: { children: ReactNode }) {
  const { session, profile } = useLearningSession();
  const ownerId = session?.user.id ?? null;
  const account = profile?.profile.user;
  const [stored, setStored] = useState<{ ownerId: string; code: NativeLanguageCode } | null>(null);
  useEffect(() => {
    let active = true;
    if (!ownerId) {
      void storage.clearAccount().catch(() => {});
      return () => { active = false; };
    }
    if (account) {
      void storage.saveAccount(ownerId, normalizeNativeLanguage(account.nativeLanguageCode), account.languageSettingsVersion ?? 1).catch(() => {});
    } else {
      void storage.readAccount(ownerId).then(value => {
        if (active && value) setStored({ ownerId, code: value.nativeLanguageCode });
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [ownerId, account]);
  // Account defaults to PT even on an English/Spanish device. Stored preferences
  // are only consulted for this authenticated owner while booting offline.
  const nativeLanguageCode = account ? normalizeNativeLanguage(account.nativeLanguageCode)
    : ownerId ? stored?.ownerId === ownerId ? stored.code : 'pt-BR'
    : normalizeNativeLanguage(Intl.DateTimeFormat().resolvedOptions().locale);
  const locale = interfaceLocaleFor(nativeLanguageCode);
  const value = useMemo<UiLanguage>(() => ({ nativeLanguageCode, locale,
    t: <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => translateUi(locale, key, ...args),
  }), [locale, nativeLanguageCode]);
  return <UiLanguageContext.Provider value={value}>{children}</UiLanguageContext.Provider>;
}
export function useUiLanguage() {
  const value = useContext(UiLanguageContext);
  if (!value) throw new Error('LanguageProvider is missing');
  return value;
}
