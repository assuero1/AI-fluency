import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

import { completeGoogleSignIn } from '@/auth/google';
import { ActionButton } from '@/components/ActionButton';
import { AppText } from '@/components/AppText';
import { LoadingState } from '@/components/LoadingState';

WebBrowser.maybeCompleteAuthSession();

export default function GoogleCallbackScreen() {
  const { code, sb_flow_id: flowId, error: providerError } = useLocalSearchParams<{ code?: string; sb_flow_id?: string; error?: string }>();
  const [error, setError] = useState<string | null>(null);
  const invalid = providerError || !code || typeof code !== 'string';
  useEffect(() => {
    let active = true;
    if (providerError || !code || typeof code !== 'string') {
      return;
    }
    void completeGoogleSignIn(code, typeof flowId === 'string' ? flowId : undefined).then(() => {
      if (active) router.replace('/');
    }).catch(() => {
      if (active) setError('Não foi possível concluir o login com Google. Tente novamente.');
    });
    return () => { active = false; };
  }, [code, flowId, providerError]);

  if (!error && !invalid) return <LoadingState title="Concluindo seu login com Google…" />;
  return <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 20 }}>
    <AppText accessibilityRole="alert">{error ?? 'O login com Google não foi concluído. Tente novamente.'}</AppText>
    <ActionButton label="Voltar para entrar" onPress={() => router.replace('/')} />
  </View>;
}
