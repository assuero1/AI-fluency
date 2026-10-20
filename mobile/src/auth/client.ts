import 'react-native-url-polyfill/auto';
import './pkce-crypto';

import { AppState } from 'react-native';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { secureSessionStorage } from './session-storage';
import { createAuthRefreshAppStateBinding } from './auth-refresh-binding';

let client: SupabaseClient | null = null;
let authRefreshBinding: ReturnType<typeof createAuthRefreshAppStateBinding> | null = null;

export function hasSupabaseConfiguration() {
  return Boolean(
    process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
  );
}

export function getSupabaseClient(): SupabaseClient {
  if (client) return client;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    throw new Error('Configure EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
  }

  client = createClient(url, publishableKey, {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  return client;
}

export function bindAuthRefreshToAppState(): () => void {
  if (!hasSupabaseConfiguration()) return () => undefined;
  const supabase = getSupabaseClient();
  authRefreshBinding ??= createAuthRefreshAppStateBinding(
    supabase.auth,
    (listener) => AppState.addEventListener('change', listener),
  );
  return authRefreshBinding.acquire();
}
