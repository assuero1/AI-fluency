import { describe, expect, it } from 'vitest';
import { readSessionLanguageSnapshot, resolveLanguageContext, assertSessionClientCompatibility, assertOriginalContentCompatibility } from '@/lib/learning/language-context';

describe('session language compatibility', () => {
  const user = { native_language_code: 'es', language_settings_version: 3 };
  const profile = { language_code: 'ja' };
  it('uses Portuguese for old clients without changing account preference', () => {
    expect(resolveLanguageContext(new Request('https://example.test'), user, profile).nativeLanguageCode).toBe('pt-BR');
    expect(user.native_language_code).toBe('es');
  });
  it('uses the account for v2; presentation headers cannot forge pedagogy', () => {
    const request = new Request('https://example.test', { headers: { 'X-Talkito-Learning-Contract': '2', 'X-Talkito-Interface-Locale': 'en-US' } });
    expect(resolveLanguageContext(request, user, profile)).toEqual({ nativeLanguageCode: 'es', interfaceLocale: 'en-US', targetLanguageCode: 'ja', languageSettingsVersion: 3 });
  });
  it('rejects a stale version when creating new content', () => {
    const request = new Request('https://example.test', { headers: { 'X-Talkito-Learning-Contract': '2', 'X-Talkito-Language-Settings-Version': '2' } });
    expect(() => resolveLanguageContext(request, user, profile)).toThrow('language_settings_conflict');
  });
  it('reads historical records independently of the current account', () => {
    expect(readSessionLanguageSnapshot({ target_language_code: 'ja' })).toEqual({ nativeLanguageCode: 'pt-BR', targetLanguageCode: 'ja', contentContractVersion: 1 });
    expect(readSessionLanguageSnapshot({ native_language_code: 'en', target_language_code: 'hi', content_contract_version: 2 }).nativeLanguageCode).toBe('en');
    expect(() => readSessionLanguageSnapshot({ native_language_code: 'fr', target_language_code: 'ja', content_contract_version: 2 })).toThrow('invalid_session_language_snapshot');
  });
  it('blocks v1 from evaluating non-Portuguese snapshots even during rollback', () => {
    const snapshot = readSessionLanguageSnapshot({ native_language_code: 'es', target_language_code: 'ja', content_contract_version: 2 });
    expect(() => assertSessionClientCompatibility(new Request('https://example.test'), snapshot)).toThrow('client_update_required');
    expect(() => assertSessionClientCompatibility(new Request('https://example.test', { headers: { 'X-Talkito-Learning-Contract': '2' } }), snapshot)).not.toThrow();
  });
  it('keeps historical feedback/topics explicit for both consumer versions', () => {
    const oldClient = new Request('https://example.test');
    const newClient = new Request('https://example.test', { headers: { 'X-Talkito-Learning-Contract': '2' } });
    expect(() => assertOriginalContentCompatibility(oldClient, undefined)).not.toThrow();
    for (const native of ['es', 'en']) {
      expect(() => assertOriginalContentCompatibility(oldClient, native)).toThrow('client_update_required');
      expect(() => assertOriginalContentCompatibility(newClient, native)).not.toThrow();
    }
    expect(() => assertOriginalContentCompatibility(newClient, 'fr')).toThrow('invalid_content_language');
  });
});
