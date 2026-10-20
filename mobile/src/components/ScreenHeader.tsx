import { useUiLanguage } from '@/i18n/LanguageProvider';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { colors, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { TalkitoIcon } from './TalkitoIcon';

export type ScreenHeaderProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  centered?: boolean;
  streak?: number;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

export function ScreenHeader({ title, subtitle, centered = false, streak, trailing, style }: ScreenHeaderProps) {
  const { t } = useUiLanguage();
  const copy = (
    <View style={[styles.copy, centered && styles.centeredCopy]}>
      {typeof title === 'string' || typeof title === 'number'
        ? <Text accessibilityRole="header" allowFontScaling style={[styles.title, centered && styles.centeredTitle]}>{title}</Text>
        : title}
      {subtitle
        ? typeof subtitle === 'string' || typeof subtitle === 'number'
          ? <Text allowFontScaling style={[styles.subtitle, centered && styles.centeredSubtitle]}>{subtitle}</Text>
          : subtitle
        : null}
    </View>
  );

  if (centered) return <View style={[styles.centered, style]}>{copy}</View>;

  return (
    <View style={[styles.row, style]}>
      {copy}
      {trailing ?? (typeof streak === 'number' ? (
        <View accessible accessibilityLabel={t('practice.streakLabel', { count: streak })} accessibilityRole="text" style={styles.streak}>
          <TalkitoIcon name="streak-flame" size={28} />
          <Text accessibilityElementsHidden allowFontScaling style={styles.streakText}>{t('practice.days', { count: streak })}</Text>
        </View>
      ) : null)}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[4] },
  centered: { alignItems: 'center' },
  copy: { minWidth: 0, flexShrink: 1 },
  centeredCopy: { alignItems: 'center' },
  title: { color: colors.text, fontFamily: fontFamilies.bold, fontSize: typeScale.title, lineHeight: 33 },
  centeredTitle: { fontSize: typeScale.centeredTitle, lineHeight: 30, textAlign: 'center' },
  subtitle: { marginTop: spacing[2], color: colors.muted, fontFamily: fontFamilies.medium, fontSize: typeScale.body, lineHeight: 22 },
  centeredSubtitle: { marginTop: 2, fontSize: typeScale.centeredSubtitle, lineHeight: 24, textAlign: 'center' },
  streak: { flexShrink: 0, minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingHorizontal: 14, paddingVertical: spacing[2], borderWidth: 1, borderColor: 'transparent', borderRadius: 999, backgroundColor: colors.sunSoft },
  streakText: { color: colors.sunText, fontFamily: fontFamilies.extrabold, fontSize: typeScale.body },
});
