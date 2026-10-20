import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), exchangeCodeForSession: vi.fn() }));
const browser = vi.hoisted(() => ({ openAuthSessionAsync: vi.fn() }));
vi.mock('../../mobile/src/auth/client', () => ({ getSupabaseClient: () => ({ auth }) }));
vi.mock('expo-linking', () => ({ createURL: () => 'talkito://auth/callback' }));
vi.mock('expo-web-browser', () => browser);
import { signInWithGoogle } from '../../mobile/src/auth/google';

describe('mobile Google sign in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.signInWithOAuth.mockResolvedValue({ data: { url: 'https://project.supabase.co/auth/v1/authorize' }, error: null });
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: { user: { id: 'user' } } }, error: null });
  });
  it('starts Google in the system browser and exchanges its code with the flow identifier', async () => {
    browser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'talkito://auth/callback?code=success&sb_flow_id=flow1234' });
    await expect(signInWithGoogle()).resolves.toBe('success');
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: 'talkito://auth/callback', skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } } });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('success', { flowId: 'flow1234' });
  });
  it.each(['cancel', 'dismiss'])('leaves the session untouched on %s', async (type) => {
    browser.openAuthSessionAsync.mockResolvedValue({ type });
    await expect(signInWithGoogle()).resolves.toBe('cancelled');
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
  it('does not open the browser if the provider is unavailable', async () => {
    auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: new Error('disabled') });
    await expect(signInWithGoogle()).rejects.toThrow('iniciar');
    expect(browser.openAuthSessionAsync).not.toHaveBeenCalled();
  });
  it('rejects a callback to another route without creating a session', async () => {
    browser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'talkito://home?code=wrong' });
    await expect(signInWithGoogle()).rejects.toThrow('inválido');
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
  it('surfaces an expired code with a retry message', async () => {
    browser.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'talkito://auth/callback?code=expired' });
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: null }, error: new Error('expired') });
    await expect(signInWithGoogle()).rejects.toThrow('Tente novamente');
  });
});
