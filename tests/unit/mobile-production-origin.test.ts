import { afterEach, describe, expect, it, vi } from 'vitest';
import appConfig from '../../mobile/app.config';

afterEach(() => vi.unstubAllEnvs());

describe('production API origin', () => {
  const configure = () => appConfig({ config: { name: 'Talkito', slug: 'talkito-mobile' } } as never);

  it.each(['http://192.168.15.149:3000', 'http://localhost:3000', '', 'https://talkito-mu.vercel.app.attacker.test'])('rejects an invalid production origin: %s', (origin) => {
    vi.stubEnv('APP_VARIANT', 'production');
    vi.stubEnv('EXPO_PUBLIC_API_URL', origin);
    expect(configure).toThrow('Build de produção exige');
  });

  it('allows the established public API in production', () => {
    vi.stubEnv('APP_VARIANT', 'production');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://talkito-mu.vercel.app');
    expect(configure().android?.package).toBe('com.talkito.app');
  });

  it('preserves local development', () => {
    vi.stubEnv('APP_VARIANT', 'development');
    vi.stubEnv('EXPO_PUBLIC_API_URL', 'http://192.168.15.149:3000');
    expect(configure().android?.package).toBe('com.talkito.mobile.development');
  });
});
