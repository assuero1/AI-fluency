import { Pressable, StyleSheet } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { colors } from '@/theme/tokens';
import { TalkitoIcon } from './TalkitoIcon';
import { useUiLanguage } from '@/i18n/LanguageProvider';

// Padrão único de volta: chevron + alvo de toque de 48px. Substitui os
// "‹" textuais que cada tela desenhava com estilo próprio.
export function BackButton({ label, onPress }: { label?: string; onPress?: () => void }) {
  const { t } = useUiLanguage();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ? t('ma.common.backTo', { destination: label }) : t('common.back')}
      onPress={onPress}
      style={({ pressed }) => [styles.hit, pressed && styles.pressed]}>
      <TalkitoIcon color={colors.brandText} name="chevron-left" size={22} />
      {label ? <Text style={styles.label}>{label}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -10, flexShrink: 0 },
  pressed: { opacity: 0.55 },
  label: { color: colors.brandText, fontSize: 16, fontWeight: '700' },
});
