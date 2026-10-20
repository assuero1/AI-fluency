import { useState } from 'react';
import Constants from 'expo-constants';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { FlashcardsScreen } from '@/features/flashcards/FlashcardsScreen';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionButton } from '@/components/ActionButton';
import { VisualFoundationGallery } from '@/features/probe/VisualFoundationGallery';
import { VoiceProbe } from '@/features/probe/VoiceProbe';
import { colors, spacing } from '@/theme/tokens';

export default function QaRoute() {
  const params = useLocalSearchParams<{ review?: string }>();
  const [panel, setPanel] = useState<'visual' | 'native'>('visual');
  if (!__DEV__ || Constants.expoConfig?.extra?.appVariant !== 'development') return <Redirect href="/home" />;

  if (params.review === '1') return <FlashcardsScreen visualPreview />;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.switcher}>
        <View style={styles.switchAction}><ActionButton compact fullWidth label="Visual" onPress={() => setPanel('visual')} variant={panel === 'visual' ? 'primary' : 'outline'} /></View>
        <View style={styles.switchAction}><ActionButton compact fullWidth label="Prova nativa" onPress={() => setPanel('native')} variant={panel === 'native' ? 'primary' : 'outline'} /></View>
      </View>
      <View style={styles.panel}>{panel === 'visual' ? <VisualFoundationGallery /> : <VoiceProbe />}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  switcher: { flexDirection: 'row', gap: spacing[2], paddingHorizontal: spacing[4], paddingVertical: spacing[2], backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line },
  switchAction: { flex: 1 },
  panel: { flex: 1 },
});
