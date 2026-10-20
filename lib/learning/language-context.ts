import 'server-only';
import { interfaceLocaleFor, isNativeLanguageCode, isTargetLanguageCode, normalizeNativeLanguage, type LanguageContext, type SessionLanguageSnapshot, type LegacySessionSnapshot } from '@talkito/contracts';
import { nativeLanguageCapabilities, LanguageContextError } from './native-language';

type UserLanguageFields = { native_language_code?: unknown; language_settings_version?: number };
type ProfileLanguageFields = { language_code: string };
export function resolveLanguageContext(request: Request, user: UserLanguageFields, profile: ProfileLanguageFields): LanguageContext {
  if (!isTargetLanguageCode(profile.language_code)) throw new LanguageContextError('invalid_target_language', 400);
  const v2 = request.headers.get('X-Talkito-Learning-Contract') === '2';
  const version = user.language_settings_version ?? 1;
  const expectedVersion = request.headers.get('X-Talkito-Language-Settings-Version');
  if (v2 && expectedVersion !== null && expectedVersion !== String(version)) throw new LanguageContextError('language_settings_conflict', 409);
  const nativeLanguageCode = v2 ? normalizeNativeLanguage(user.native_language_code) : 'pt-BR';
  const requestedLocale = request.headers.get('X-Talkito-Interface-Locale');
  return {
    nativeLanguageCode,
    interfaceLocale: requestedLocale === 'pt-BR' || requestedLocale === 'es-ES' || requestedLocale === 'en-US' ? requestedLocale : interfaceLocaleFor(nativeLanguageCode),
    targetLanguageCode: profile.language_code,
    languageSettingsVersion: version,
  };
}

export function readSessionLanguageSnapshot(record: {
  native_language_code?: unknown; target_language_code?: unknown; content_contract_version?: unknown;
}, legacyTargetLanguage?: string): SessionLanguageSnapshot | LegacySessionSnapshot {
  const target = record.target_language_code ?? legacyTargetLanguage;
  if (!isTargetLanguageCode(target)) throw new LanguageContextError('invalid_session_language_snapshot', 409);
  if (record.content_contract_version == null || record.content_contract_version === 1) {
    if (record.native_language_code != null && record.native_language_code !== 'pt-BR') throw new LanguageContextError('invalid_session_language_snapshot', 409);
    return { nativeLanguageCode: 'pt-BR', targetLanguageCode: target, contentContractVersion: 1 };
  }
  if (record.content_contract_version !== 2 || !isNativeLanguageCode(record.native_language_code)) throw new LanguageContextError('invalid_session_language_snapshot', 409);
  return { nativeLanguageCode: record.native_language_code, targetLanguageCode: target, contentContractVersion: 2 };
}

export function assertSessionClientCompatibility(request: Request, snapshot: SessionLanguageSnapshot | LegacySessionSnapshot) {
  if (request.headers.get('X-Talkito-Learning-Contract') !== '2' && snapshot.nativeLanguageCode !== 'pt-BR') throw new LanguageContextError('client_update_required', 409);
}

/** Domain entrypoints also run from server components, so absence of a request
 * scope means a legacy caller. Only that known Next.js error is tolerated. */
export async function getLanguageRequest(): Promise<Request> {
  const { headers } = await import('next/headers');
  try {
    const requestHeaders = new Headers(await headers());
    // New SSR pages render using the authenticated account context. Legacy API
    // requests still require an explicit contract header.
    if (!requestHeaders.has('X-Talkito-Learning-Contract') && (requestHeaders.get('accept')?.includes('text/html') || requestHeaders.get('rsc') === '1')) requestHeaders.set('X-Talkito-Learning-Contract', '2');
    return new Request('http://talkito.internal', { headers: requestHeaders });
  } catch (error) {
    if (error instanceof Error && /outside a request scope/.test(error.message)) return new Request('http://talkito.internal');
    throw error;
  }
}
export async function getRequestLanguageContext(user: UserLanguageFields, profile: ProfileLanguageFields) {
  return resolveLanguageContext(await getLanguageRequest(), user, profile);
}
export async function assertRequestSessionCompatibility(record: Parameters<typeof readSessionLanguageSnapshot>[0], legacyTargetLanguage: string) {
  const snapshot = readSessionLanguageSnapshot(record, legacyTargetLanguage);
  assertSessionClientCompatibility(await getLanguageRequest(), snapshot);
  return snapshot;
}
/** Historical generated text keeps its origin even after account changes. */
export function assertOriginalContentCompatibility(request: Request, nativeLanguageCode: unknown) {
  const native = nativeLanguageCode ?? 'pt-BR';
  if (!isNativeLanguageCode(native)) throw new LanguageContextError('invalid_content_language', 409);
  if (request.headers.get('X-Talkito-Learning-Contract') !== '2' && native !== 'pt-BR') throw new LanguageContextError('client_update_required', 409);
}
export function sessionCreationFields(context: LanguageContext, contentContractVersion: 1 | 2) {
  return {
    native_language_code: context.nativeLanguageCode,
    target_language_code: context.targetLanguageCode,
    content_contract_version: contentContractVersion,
    expected_language_settings_version: context.languageSettingsVersion,
  };
}

export function pedagogicalLanguageName(code: import('@talkito/contracts').NativeLanguageCode) {
  return { 'pt-BR': 'português brasileiro', es: 'espanhol', en: 'inglês' }[code];
}

/** Auxiliary translations use account preference or an owned content snapshot;
 * a client-supplied destination label is never an authority. */
export async function resolveAuxiliaryNativeLanguage(request: Request, linkage: { conversationId?: unknown; messageId?: unknown }) {
  const { getSessionUser } = await import('./profile');
  const { getTeableClient } = await import('@/lib/supabase/client');
  const user = await getSessionUser();
  if (typeof linkage.conversationId !== 'string' || !linkage.conversationId) {
    if (linkage.messageId != null) throw new LanguageContextError('invalid_translation_context', 400);
    return request.headers.get('X-Talkito-Learning-Contract') === '2' ? normalizeNativeLanguage(user.fields.native_language_code) : 'pt-BR';
  }
  const client = getTeableClient();
  const conversation = await client.getRecord<import('./conversations').ConversationFields>('conversations', linkage.conversationId);
  if (conversation.fields.user_id !== user.id) throw new LanguageContextError('content_not_found', 404);
  if (typeof linkage.messageId === 'string') {
    const message = await client.getRecord<import('./conversations').MessageFields>('messages', linkage.messageId);
    if (message.fields.conversation_id !== conversation.id || message.fields.user_id !== user.id) throw new LanguageContextError('content_not_found', 404);
  }
  const profile = await client.getRecord<import('./profile').LanguageProfileFields>('languageProfiles', conversation.fields.language_profile_id);
  if (profile.fields.user_id !== user.id) throw new LanguageContextError('content_not_found', 404);
  const snapshot = readSessionLanguageSnapshot(conversation.fields, profile.fields.language_code);
  assertSessionClientCompatibility(request, snapshot);
  return snapshot.nativeLanguageCode;
}

export function assertNewLanguageContentCapability(context: LanguageContext, user: { native_language_expansion_enabled?: boolean }) {
  if (!nativeLanguageCapabilities(user).includes(context.nativeLanguageCode)) throw new LanguageContextError('native_language_unavailable', 409);
}
