import { Image, StyleSheet, View } from 'react-native';

import { AppText as Text } from '@/components/AppText';
import { colors } from '@/theme/tokens';

import { languageFlagFor } from './language-flags';

const flagImages = {
  en: require('../../assets/icons/talkito/language-flags-v1/en.png'),
  es: require('../../assets/icons/talkito/language-flags-v1/es.png'),
  fr: require('../../assets/icons/talkito/language-flags-v1/fr.png'),
  it: require('../../assets/icons/talkito/language-flags-v1/it.png'),
  ja: require('../../assets/icons/talkito/language-flags-v1/ja.png'),
  zh: require('../../assets/icons/talkito/language-flags-v1/zh.png'),
  hi: require('../../assets/icons/talkito/language-flags-v1/hi.png'),
} as const;

export function LanguageFlag({ code, size = 48 }: { code: string; size?: number }) {
  const artwork = languageFlagFor(code);
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.badge, { width: size, height: size, borderRadius: size * 0.3 }]}>
    {artwork ? <Image accessible={false} resizeMode="contain" source={flagImages[artwork.asset]} style={{ width: size, height: size }} /> : <Text style={styles.fallback}>{code.slice(0, 2).toUpperCase()}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F9F3E8', borderWidth: 1, borderColor: colors.line, shadowColor: colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 4, elevation: 1 },
  fallback: { color: colors.brandText, fontSize: 14, fontWeight: '900' },
});
