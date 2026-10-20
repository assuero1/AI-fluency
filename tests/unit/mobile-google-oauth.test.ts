import { describe, expect, it, vi } from 'vitest';
import { createGoogleCodeExchange, parseGoogleCallback } from '../../mobile/src/auth/google-oauth';

describe('Google OAuth callback', () => {
  it.each(['talkito', 'talkito-preview', 'talkito-dev'])('accepts the exact %s callback', (scheme) => {
    expect(parseGoogleCallback(`${scheme}://auth/callback?code=abc`, `${scheme}://auth/callback`)).toBe('abc');
  });
  it.each([
    'other://auth/callback?code=abc',
    'talkito://home?code=abc',
    'talkito://auth/callback/other?code=abc',
    'talkito://auth/callback',
    'talkito://auth/callback?error=access_denied&code=abc',
  ])('rejects invalid or denied callbacks %s', (url) => {
    expect(() => parseGoogleCallback(url, 'talkito://auth/callback')).toThrow();
  });
  it('exchanges a code once when the browser and router deliver it together', async () => {
    const exchange = vi.fn(async () => undefined);
    const complete = createGoogleCodeExchange(exchange);
    const first = complete('abc');
    expect(complete('abc')).toBe(first);
    await first;
    await complete('abc');
    expect(exchange).toHaveBeenCalledTimes(1);
    await complete('next');
    expect(exchange).toHaveBeenCalledTimes(2);
  });
  it('preserves a failed exchange and permits a new login attempt', async () => {
    const exchange = vi.fn().mockRejectedValueOnce(new Error('expired')).mockResolvedValue(undefined);
    const complete = createGoogleCodeExchange(exchange);
    await expect(complete('old')).rejects.toThrow('expired');
    await expect(complete('old')).rejects.toThrow('expired');
    await expect(complete('new')).resolves.toBeUndefined();
    expect(exchange).toHaveBeenCalledTimes(2);
  });
});
