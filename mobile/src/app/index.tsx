import { useEffect } from 'react';
import { router, useLocalSearchParams } from 'expo-router';

import { useLearningSession } from '@/auth/learning-session';
import { LoadingState } from '@/components/LoadingState';
import { AuthScreen } from '@/features/auth/AuthScreen';

export default function EntryScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const { session } = useLearningSession();

  useEffect(() => {
    if (session) router.replace('/home');
  }, [session]);

  if (session === undefined || session) return <LoadingState title="Preparando seu espaço de aprendizagem…" />;
  const initialMode = params.mode === 'reset' ? 'reset' : 'login';
  return <AuthScreen initialMode={initialMode} key={initialMode} />;
}
