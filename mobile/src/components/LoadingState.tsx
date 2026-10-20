import { useEffect, useState } from 'react';
import { Modal, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import type { SectionTone } from '@talkito/contracts';
import { colors, motion, radii, sections, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { LoadingArtwork, LoadingBackdrop, LoadingPulse } from './LoadingArtwork';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export type LoadingStateProps = {
  variant?: 'screen' | 'overlay' | 'inline';
  section?: SectionTone;
  title?: string;
  note?: string;
  tips?: readonly string[];
  accessibilityLabel?: string;
};

export function LoadingState({
  variant = 'screen',
  section = 'brand',
  title,
  note,
  tips,
  accessibilityLabel,
}: LoadingStateProps) {
  const { t } = useUiLanguage();
  const [tipIndex, setTipIndex] = useState(0);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const palette = sections[section];
  const artworkSize = variant === 'inline' ? 132 : Math.min(windowWidth * (variant === 'overlay' ? 0.56 : 0.64), variant === 'overlay' ? 220 : 244);

  useEffect(() => {
    if (!tips || tips.length < 2) return;
    const timer = setInterval(() => setTipIndex((index) => (index + 1) % tips.length), motion.loadingTipMs);
    return () => clearInterval(timer);
  }, [tips]);

  const details = <>
    {title ? <Text allowFontScaling style={[styles.title, variant === 'inline' && styles.inlineTitle, { color: palette.text }]}>{title}</Text> : null}
    <LoadingPulse compact={variant === 'inline'} palette={palette} />
    {note ? <Text allowFontScaling style={[styles.note, variant === 'inline' && styles.inlineNote]}>{note}</Text> : null}
    {tips?.length ? <Text accessibilityLiveRegion="polite" allowFontScaling style={[styles.note, styles.tip, variant === 'inline' && styles.inlineNote]}>{tips[tipIndex]}</Text> : null}
  </>;

  const content = (
    <View
      accessibilityLabel={accessibilityLabel ?? title ?? t('common.loading')}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      style={[
        styles.box,
        variant === 'overlay' && [styles.overlayBox, { width: Math.min(windowWidth * 0.88, 380) }],
        variant === 'inline' && styles.inlineBox,
      ]}>
      {variant === 'overlay' ? <LoadingBackdrop compact palette={palette} /> : null}
      <LoadingArtwork compact={variant === 'inline'} palette={palette} size={artworkSize} />
      {details}
    </View>
  );

  if (variant === 'overlay') {
    return <Modal animationType="fade" statusBarTranslucent transparent visible><View accessibilityViewIsModal style={styles.overlay}>{content}</View></Modal>;
  }
  if (variant === 'inline') return content;
  return <View accessibilityLabel={accessibilityLabel ?? title ?? t('common.loading')} accessibilityLiveRegion="polite" accessibilityRole="progressbar" style={[styles.screen, { minHeight: Math.max(tips?.length ? 680 : 520, windowHeight * 0.82) }]}>
    <LoadingBackdrop palette={palette} />
    <View style={[styles.centeredArtwork, { transform: [{ translateY: -artworkSize / 2 }] }]}><LoadingArtwork palette={palette} size={artworkSize} /></View>
    <View style={[styles.screenDetails, { marginTop: artworkSize / 2 + spacing[4] }]}>{details}</View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: '100%', overflow: 'hidden', backgroundColor: colors.background },
  centeredArtwork: { position: 'absolute', top: '50%', left: 0, right: 0, alignItems: 'center' },
  screenDetails: { position: 'absolute', top: '50%', left: spacing[6], right: spacing[6], alignItems: 'center', gap: spacing[3] },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[6], backgroundColor: 'rgba(31,31,31,0.4)' },
  box: { alignItems: 'center', gap: spacing[3] },
  overlayBox: { paddingHorizontal: spacing[5], paddingVertical: spacing[6], overflow: 'hidden', borderRadius: radii.large, backgroundColor: colors.surface, shadowColor: colors.text, shadowOffset: { width: 0, height: 16 }, shadowOpacity: 0.08, shadowRadius: 40, elevation: 8 },
  inlineBox: { gap: spacing[2] },
  title: { color: colors.text, fontFamily: fontFamilies.extrabold, fontSize: typeScale.centeredSubtitle, lineHeight: 24, textAlign: 'center' },
  inlineTitle: { fontSize: typeScale.meta, lineHeight: 19, textAlign: 'left' },
  note: { maxWidth: 320, color: colors.muted, fontFamily: fontFamilies.medium, fontSize: typeScale.loadingNote, lineHeight: 19, textAlign: 'center' },
  inlineNote: { maxWidth: 220, fontSize: typeScale.caption, lineHeight: 17, textAlign: 'left' },
  tip: { minHeight: 19 },
});
