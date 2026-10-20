import { isNativeLanguageCode, type NativeLanguageCode } from '@talkito/contracts';
export type UiLanguageStore = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> };
const ACCOUNT_KEY = 'talkito.ui-language.account';
export function createUiLanguageStorage(store: UiLanguageStore) {
  let writes: Promise<void> = Promise.resolve();
  const enqueue = (write: () => Promise<void>) => {
    const result = writes.then(write);
    writes = result.catch(() => {});
    return result;
  };
  return {
    async readAccount(ownerId: string): Promise<{ nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number } | null> {
      await writes;
      const raw = await store.getItem(ACCOUNT_KEY);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw);
        if (value?.ownerId !== ownerId || !isNativeLanguageCode(value.nativeLanguageCode) || !Number.isSafeInteger(value.languageSettingsVersion) || value.languageSettingsVersion < 1) return null;
        return { nativeLanguageCode: value.nativeLanguageCode, languageSettingsVersion: value.languageSettingsVersion };
      } catch { return null; }
    },
    saveAccount(ownerId: string, nativeLanguageCode: NativeLanguageCode, languageSettingsVersion: number) {
      return enqueue(() => store.setItem(ACCOUNT_KEY, JSON.stringify({ ownerId, nativeLanguageCode, languageSettingsVersion })));
    },
    clearAccount() { return enqueue(() => store.removeItem(ACCOUNT_KEY)); },
  };
}
