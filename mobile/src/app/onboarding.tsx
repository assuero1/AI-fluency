import { useLocalSearchParams } from 'expo-router';

import { LanguageSelectionScreen } from '@/features/onboarding/LanguageSelectionScreen';
import { OnboardingScreen } from '@/features/onboarding/OnboardingScreen';

export default function OnboardingRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  if (mode === 'language') return <LanguageSelectionScreen />;
  return <OnboardingScreen />;
}
