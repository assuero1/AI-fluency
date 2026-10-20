import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ set: vi.fn(), user: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ setNativeLanguage: mocks.set }) }));
vi.mock('@/lib/learning/profile', () => ({ getSessionUser: mocks.user }));
import { assertNewLanguageContentCapability } from '@/lib/learning/language-context';
import { setNativeLanguage, validateNativeLanguageWrite, nativeLanguageCapabilities } from '@/lib/learning/native-language';

describe('native language preference', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED', 'false'); mocks.user.mockResolvedValue({ id: 'owner', fields: {} }); });
  it('rejects aliases and invalid versions before any write', async () => {
    for (const code of ['pt', 'es-MX', 'fr', null]) expect(() => validateNativeLanguageWrite(code, 1)).toThrow();
    for (const version of [0, -1, 1.5, NaN, undefined]) expect(() => validateNativeLanguageWrite('es', version)).toThrow();
    await expect(setNativeLanguage('owner', 'es-MX', 1)).rejects.toMatchObject({ status: 400 });
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('keeps the expansion closed by default', async () => {
    expect(nativeLanguageCapabilities()).toEqual(['pt-BR']);
    await expect(setNativeLanguage('owner', 'es', 1)).rejects.toMatchObject({ status: 409, code: 'native_language_unavailable' });
  });
  it('the global kill switch closes new preferences even for an allowlisted account', async () => {
    expect(nativeLanguageCapabilities({ native_language_expansion_enabled: true })).toEqual(['pt-BR']);
    vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED', 'true');
    expect(nativeLanguageCapabilities({ native_language_expansion_enabled: true })).toEqual(['pt-BR', 'es', 'en']);
    expect(nativeLanguageCapabilities({ native_language_expansion_enabled: false })).toEqual(['pt-BR']);
  });
  it('checks owner and delegates version/no-op to the atomic RPC', async () => {
    vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED', 'true');
    mocks.user.mockResolvedValue({ id: 'owner', fields: { native_language_expansion_enabled: true } });
    await expect(setNativeLanguage('other', 'es', 1)).rejects.toMatchObject({ status: 403 });
    mocks.set.mockResolvedValue({ nativeLanguageCode: 'es', languageSettingsVersion: 2 });
    expect(await setNativeLanguage('owner', 'es', 1)).toEqual({ nativeLanguageCode: 'es', languageSettingsVersion: 2 });
    expect(mocks.set).toHaveBeenCalledWith('owner', 'es', 1);
  });
  it('preserves concurrency errors as a stable HTTP409 code', async () => {
    vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED', 'true');
    mocks.user.mockResolvedValue({ id: 'owner', fields: { native_language_expansion_enabled: true } });
    mocks.set.mockRejectedValue(new Error('language_settings_conflict'));
    await expect(setNativeLanguage('owner', 'en', 1)).rejects.toMatchObject({ status: 409, code: 'language_settings_conflict' });
  });
});

it('the kill switch blocks new non-PT content without blocking PT', () => {
  vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED', 'false');
  const context = { nativeLanguageCode: 'es' as const, targetLanguageCode: 'ja' as const, interfaceLocale: 'es-ES' as const, languageSettingsVersion: 2 };
  expect(() => assertNewLanguageContentCapability(context, { native_language_expansion_enabled: true })).toThrow('native_language_unavailable');
  expect(() => assertNewLanguageContentCapability({ ...context, nativeLanguageCode: 'pt-BR' }, {})).not.toThrow();
});
