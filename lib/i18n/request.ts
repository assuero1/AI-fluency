import 'server-only';
import { interfaceLocaleFor, normalizeNativeLanguage } from '@talkito/contracts';
import { getSessionUser, UnauthenticatedError } from '@/lib/learning/profile';
import { cookies } from 'next/headers';
async function anonymousNativeLanguage() {
  return normalizeNativeLanguage((await cookies()).get('talkito-ui-language')?.value);
}
export async function getRequestUiLocale() {
  try {
    const user = await getSessionUser();
    return interfaceLocaleFor(normalizeNativeLanguage(user.fields.native_language_code));
  } catch (error) {
    if (error instanceof UnauthenticatedError) return interfaceLocaleFor(await anonymousNativeLanguage());
    throw error;
  }
}

export async function getRequestUiLanguage() {
  try {
    const user = await getSessionUser();
    return { nativeLanguageCode: normalizeNativeLanguage(user.fields.native_language_code), languageSettingsVersion: user.fields.language_settings_version ?? 1, userId: user.id };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { nativeLanguageCode: await anonymousNativeLanguage(), languageSettingsVersion: 1, userId: null };
    throw error;
  }
}
