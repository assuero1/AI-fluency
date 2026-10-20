import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomValues: (array: Uint8Array) => webcrypto.getRandomValues(array),
  digest: (algorithm: string, data: BufferSource) => webcrypto.subtle.digest(algorithm, data),
}));
afterEach(() => vi.unstubAllGlobals());

describe('Google PKCE on Hermes', () => {
  it('uses native randomness and S256 rather than the plain fallback without WebCrypto', async () => {
    vi.stubGlobal('crypto', undefined);
    await import('../../mobile/src/auth/pkce-crypto');
    const store = new Map<string, string>();
    const supabase = createClient('https://project.supabase.co', 'public-test-key', {
      auth: { flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false,
        storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: (key) => { store.delete(key); } } },
    });
    const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: 'talkito://auth/callback', skipBrowserRedirect: true } });
    expect(error).toBeNull();
    const url = new URL(data.url!);
    expect(url.searchParams.get('code_challenge_method')).toBe('s256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store.size).toBeGreaterThan(0);
  });
});
