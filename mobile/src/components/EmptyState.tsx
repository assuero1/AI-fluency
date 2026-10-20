import type { ReactNode } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { colors, radii, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { isPngIcon, TalkitoIcon, type TalkitoIconName } from './TalkitoIcon';

export type EmptyStateTone = 'primary' | 'warning' | 'info' | 'danger';

export type EmptyStateProps = {
  title: string;
  description?: ReactNode;
  talkitoIcon?: TalkitoIconName;
  mascotSource?: ImageSourcePropType;
  tone?: EmptyStateTone;
  children?: ReactNode;
  centered?: boolean;
  style?: StyleProp<ViewStyle>;
};

const tones = {
  primary: { background: colors.brandSoft, foreground: colors.brand },
  warning: { background: colors.warningSoft, foreground: colors.warning },
  info: { background: colors.infoSoft, foreground: colors.info },
  danger: { background: colors.dangerSoft, foreground: colors.danger },
} as const;

export function EmptyState({ title, description, talkitoIcon, mascotSource, tone = 'primary', children, centered = false, style }: EmptyStateProps) {
  const palette = tones[tone];
  return (
    <View accessibilityLabel={typeof description === 'string' ? `${title}. ${description}` : title} style={[styles.root, centered && styles.centered, style]}>
      {mascotSource ? (
        <Image accessible={false} resizeMode="contain" source={mascotSource} style={styles.mascot} />
      ) : (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.iconBubble, talkitoIcon && isPngIcon(talkitoIcon) && styles.illustratedBubble, { backgroundColor: palette.background }]}>
          {talkitoIcon ? <TalkitoIcon color={palette.foreground} name={talkitoIcon} size={isPngIcon(talkitoIcon) ? 78 : 46} /> : null}
        </View>
      )}
      <Text accessibilityRole="header" allowFontScaling style={[styles.title, centered && styles.centeredText]}>{title}</Text>
      {description
        ? typeof description === 'string' || typeof description === 'number'
          ? <Text allowFontScaling style={[styles.description, centered && styles.centeredText]}>{description}</Text>
          : description
        : null}
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'flex-start', gap: 10, paddingVertical: 26 },
  centered: { alignItems: 'center' },
  iconBubble: { width: 82, height: 82, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  illustratedBubble: { width: 112, height: 112 },
  mascot: { width: 72, height: 72 },
  title: { color: colors.text, fontFamily: fontFamilies.bold, fontSize: typeScale.rowTitle, lineHeight: 22 },
  description: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: typeScale.meta, lineHeight: 20 },
  centeredText: { textAlign: 'center' },
  actions: { width: '100%', marginTop: spacing[2], gap: spacing[2] },
});
