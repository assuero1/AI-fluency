import { useEffect, useState } from 'react';
import { Animated, AppState, Easing, Image, StyleSheet, View, type ViewStyle } from 'react-native';

import { useReducedMotionPreference } from '@/features/gamification/useReducedMotion';
import { colors, radii } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

import { TalkitoIcon, type TalkitoPngIconName } from './TalkitoIcon';
import { mascotArtwork } from './Mascot';

type Palette = { solid: string; deep: string; soft: string; text: string };

const backdropIcons: { name: TalkitoPngIconName; position: ViewStyle; size: number; phase: number; rotation: string }[] = [
  { name: 'calendar-desk', position: { top: '9%', left: '8%' }, size: 72, phase: 0, rotation: '-12deg' },
  { name: 'lightbulb', position: { top: '12%', right: '9%' }, size: 60, phase: 0.2, rotation: '13deg' },
  { name: 'target', position: { top: '33%', left: '2%' }, size: 62, phase: 0.4, rotation: '9deg' },
  { name: 'growth-stairs', position: { top: '35%', right: '3%' }, size: 68, phase: 0.6, rotation: '-10deg' },
  { name: 'brain', position: { bottom: '18%', left: '9%' }, size: 58, phase: 0.8, rotation: '8deg' },
  { name: 'listening-bubble', position: { bottom: '16%', right: '8%' }, size: 70, phase: 0.1, rotation: '-8deg' },
];

function useLoadingMotion() {
  const [progress] = useState(() => new Animated.Value(0));
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const reducedMotion = useReducedMotionPreference();

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    progress.stopAnimation();
    progress.setValue(0);
    if (!appActive || reducedMotion !== false) return;

    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1,
      duration: 2700,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    animation.start();
    return () => animation.stop();
  }, [appActive, progress, reducedMotion]);

  return progress;
}

export function LoadingBackdrop({ palette, compact = false }: { palette: Palette; compact?: boolean }) {
  const progress = useLoadingMotion();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.backdrop}>
      <View style={[styles.backdropGlow, compact && styles.compactGlow, { backgroundColor: palette.soft, borderColor: `${palette.solid}24` }]} />
      <View style={[styles.backdropRing, compact && styles.compactRing, { borderColor: `${palette.solid}2B` }]} />
      {backdropIcons.map(({ name, position, size, phase, rotation }) => {
        const drift = progress.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -7 - phase * 5, 2, 7 + phase * 4, 0] });
        const scale = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.96, 1.04, 0.96] });
        const iconSize = compact ? size * 0.58 : size;
        return (
          <Animated.View key={name} style={[styles.backdropIcon, position, { width: iconSize, height: iconSize, transform: [{ translateY: drift }, { rotate: rotation }, { scale }] }]}>
            <TalkitoIcon name={name} size={iconSize} />
          </Animated.View>
        );
      })}
    </View>
  );
}

export function LoadingArtwork({ palette, compact = false, size }: { palette: Palette; compact?: boolean; size: number }) {
  const progress = useLoadingMotion();
  const float = progress.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -8, 0, 4, 0] });
  const tilt = progress.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: ['0deg', '-2deg', '0deg', '2deg', '0deg'] });
  const leftFloat = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -7, 0] });
  const rightFloat = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [-5, 3, -5] });
  const sparkleScale = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.85, 1.15, 0.85] });

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.scene, { width: size, height: size }]}>
      <View style={[styles.halo, { top: size * 0.09, left: size * 0.09, width: size * 0.82, height: size * 0.82, borderRadius: size, backgroundColor: palette.soft, borderColor: `${palette.solid}33` }]} />
      <View style={[styles.orbit, { top: size * 0.03, left: size * 0.03, width: size * 0.94, height: size * 0.94, borderRadius: size, borderColor: `${palette.solid}40` }]} />
      <View style={[styles.ground, { bottom: size * 0.09, left: size * 0.26, width: size * 0.48, height: size * 0.065, borderRadius: size, backgroundColor: `${palette.deep}20` }]} />
      <Animated.View style={[styles.mascotWrap, { width: size * 0.82, height: size * 0.82, bottom: size * 0.09, left: size * 0.09, transform: [{ translateY: float }, { rotate: tilt }] }]}>
        <Image accessible={false} resizeMode="contain" source={mascotArtwork} style={styles.mascot} />
      </Animated.View>
      <Animated.View style={[styles.leftBadge, compact && styles.compactBadge, { width: size * 0.26, height: size * 0.26, top: size * 0.2, left: size * 0.01, borderColor: `${palette.solid}4D`, transform: [{ translateY: leftFloat }, { rotate: '-9deg' }] }]}>
        <TalkitoIcon name="book-open" size={compact ? 30 : 48} />
      </Animated.View>
      <Animated.View style={[styles.rightBadge, compact && styles.compactBadge, { width: size * 0.25, height: size * 0.25, top: size * 0.29, right: size * 0.015, borderColor: `${palette.solid}4D`, transform: [{ translateY: rightFloat }, { rotate: '9deg' }] }]}>
        <TalkitoIcon name="speech-bubble" size={compact ? 29 : 47} />
      </Animated.View>
      <Animated.View style={[styles.sparkle, { top: size * 0.065, right: size * 0.14, transform: [{ scale: sparkleScale }] }]}>
        <TalkitoIcon name="sparkles" size={compact ? 27 : 40} />
      </Animated.View>
      {!compact ? <View style={[styles.wordBadge, { bottom: size * 0.1, right: size * 0.01, borderColor: `${palette.solid}4D` }]}><View style={[styles.wordDot, { backgroundColor: palette.solid }]} /><Animated.Text style={[styles.wordText, { color: palette.text }]}>Aa</Animated.Text></View> : null}
    </View>
  );
}

export function LoadingPulse({ palette, compact = false }: { palette: Palette; compact?: boolean }) {
  const progress = useLoadingMotion();
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.pulseRow, compact && styles.compactPulseRow]}>
    {[0, 1, 2].map((index) => {
      const peak = 0.2 + index * 0.3;
      const scale = progress.interpolate({ inputRange: [0, peak - 0.14, peak, peak + 0.14, 1], outputRange: [0.8, 0.8, 1.35, 0.8, 0.8] });
      return <Animated.View key={index} style={[styles.dot, compact && styles.compactDot, { backgroundColor: palette.solid, transform: [{ scale }] }]} />;
    })}
  </View>;
}

export function ChatLoadingPulse() {
  return <LoadingPulse compact palette={{ solid: colors.chat, deep: colors.chatDeep, soft: colors.chatSoft, text: colors.chatText }} />;
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  backdropGlow: { position: 'absolute', alignSelf: 'center', top: '50%', width: 420, height: 420, marginTop: -210, borderRadius: 210, borderWidth: 1 },
  backdropRing: { position: 'absolute', alignSelf: 'center', top: '50%', width: 530, height: 530, marginTop: -265, borderRadius: 265, borderWidth: 2, borderStyle: 'dashed' },
  compactGlow: { width: 245, height: 245, marginTop: -122, borderRadius: 123 },
  compactRing: { width: 320, height: 320, marginTop: -160, borderRadius: 160 },
  backdropIcon: { position: 'absolute', opacity: 0.68 },
  scene: { alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', borderWidth: 2 },
  orbit: { position: 'absolute', borderWidth: 1.5, borderStyle: 'dashed' },
  ground: { position: 'absolute' },
  mascotWrap: { position: 'absolute' },
  mascot: { width: '100%', height: '100%' },
  leftBadge: { position: 'absolute', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1.5, borderRadius: radii.medium, shadowColor: colors.text, shadowOpacity: 0.09, shadowOffset: { width: 0, height: 5 }, shadowRadius: 9, elevation: 3 },
  rightBadge: { position: 'absolute', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1.5, borderRadius: radii.medium, shadowColor: colors.text, shadowOpacity: 0.09, shadowOffset: { width: 0, height: 5 }, shadowRadius: 9, elevation: 3 },
  compactBadge: { borderRadius: radii.small },
  sparkle: { position: 'absolute' },
  wordBadge: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1.5, shadowColor: colors.text, shadowOpacity: 0.07, shadowOffset: { width: 0, height: 4 }, shadowRadius: 7, elevation: 2 },
  wordDot: { width: 7, height: 7, borderRadius: 4 },
  wordText: { fontFamily: fontFamilies.extrabold, fontSize: 14 },
  pulseRow: { height: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  compactPulseRow: { height: 18, gap: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  compactDot: { width: 7, height: 7, borderRadius: 4 },
});
