import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

type WordsPaginationProps = { page: number; totalPages: number; disabled?: boolean; onPageChange: (page: number) => void };

export function WordsPagination({ page, totalPages, disabled = false, onPageChange }: WordsPaginationProps) {
  const { t } = useUiLanguage();
  if (totalPages <= 1) return null;
  return (
    <View accessibilityLabel={t('ml.words.pagination')} style={styles.root}>
      <PageButton disabled={disabled || page <= 1} label={t('ml.words.previous')} onPress={() => onPageChange(page - 1)} />
      <Text accessibilityLiveRegion="polite" style={styles.label}>{t('ml.words.pageOf', { page: String(page), total: String(totalPages) })}</Text>
      <PageButton disabled={disabled || page >= totalPages} label={t('ml.words.next')} onPress={() => onPageChange(page + 1)} />
    </View>
  );
}

function PageButton({ disabled, label, onPress }: { disabled: boolean; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && !disabled && styles.pressed]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  root: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3], paddingHorizontal: spacing[1], paddingTop: spacing[4], paddingBottom: spacing[5] },
  button: { minWidth: 94, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[3], borderRadius: radii.medium, backgroundColor: colors.wordsSoft },
  buttonText: { color: colors.wordsText, fontFamily: fontFamilies.extrabold, fontSize: 14 },
  label: { flexShrink: 1, color: colors.muted, fontFamily: fontFamilies.semibold, fontSize: 13, textAlign: 'center' },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.65 },
});
