import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { getSupabaseClient } from './client';
import { createGoogleCodeExchange, parseGoogleCallback } from './google-oauth';

export const completeGoogleSignIn = createGoogleCodeExchange(async (code, flowId) => {
  const { data, error } = await getSupabaseClient().auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
  if (error || !data.session) throw new Error('Não foi possível concluir o login com Google. Tente novamente.');
});

export async function signInWithGoogle(): Promise<'success' | 'cancelled'> {
  const redirectTo = Linking.createURL('auth/callback');
  const { data, error } = await getSupabaseClient().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
  });
  if (error || !data.url) throw new Error('Não foi possível iniciar o login com Google. Tente novamente.');
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return 'cancelled';
  await completeGoogleSignIn(parseGoogleCallback(result.url, redirectTo), new URL(result.url).searchParams.get('sb_flow_id') ?? undefined);
  return 'success';
}
