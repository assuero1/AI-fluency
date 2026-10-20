import 'server-only';
import { isNativeLanguageCode, type NativeLanguageCode } from '@talkito/contracts';
import { getTeableClient } from '@/lib/supabase/client';
import { getSessionUser } from './profile';

export class LanguageContextError extends Error {
  constructor(public code: string, public status: number) { super(code); }
}
export function nativeLanguageCapabilities(user?: { native_language_expansion_enabled?: boolean }): NativeLanguageCode[] {
  return (process.env.NATIVE_LANGUAGE_EXPANSION_ENABLED === 'true' && (!user || user.native_language_expansion_enabled === true)) ? ['pt-BR', 'es', 'en'] : ['pt-BR'];
}
export function validateNativeLanguageWrite(code: unknown, version: unknown): asserts code is NativeLanguageCode {
  if (!isNativeLanguageCode(code)) throw new LanguageContextError('invalid_native_language', 400);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) throw new LanguageContextError('invalid_language_settings_version', 400);
}
export async function setNativeLanguage(userId: string, code: unknown, expectedVersion: number) {
  validateNativeLanguageWrite(code, expectedVersion);
  const user = await getSessionUser();
  if (user.id !== userId) throw new LanguageContextError('language_settings_forbidden', 403);
  if (!nativeLanguageCapabilities(user.fields).includes(code)) throw new LanguageContextError('native_language_unavailable', 409);
  try {
    return await getTeableClient().setNativeLanguage(userId, code, expectedVersion);
  } catch (error) {
    if (error instanceof Error && error.message.includes('native_language_unavailable')) throw new LanguageContextError('native_language_unavailable', 409);
    if (error instanceof Error && error.message.includes('language_settings_conflict')) throw new LanguageContextError('language_settings_conflict', 409);
    throw error;
  }
}
