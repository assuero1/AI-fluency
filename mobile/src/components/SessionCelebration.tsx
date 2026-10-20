import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { playFeedback } from '@/features/gamification/feedback';
import { useReducedMotionPreference } from '@/features/gamification/useReducedMotion';
import { colors } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

import { TalkitoIcon } from './TalkitoIcon';
import { celebrationPlan, claimCelebrationEvent } from './celebration-contract';

const PARTICLES = [
  { x: -78, y: -46, color: '#F0B323' }, { x: -48, y: -74, color: '#6EC41A' },
  { x: -18, y: -58, color: '#5B4CF0' }, { x: 21, y: -72, color: '#E05252' },
  { x: 51, y: -51, color: '#0D8ACB' }, { x: 80, y: -31, color: '#F0B323' },
  { x: -68, y: -16, color: '#E05252' }, { x: 67, y: 3, color: '#6EC41A' },
] as const;

type Props = { score: number; eyebrow: string; eventKey: string; scopeKey: string };

export function SessionCelebration({ score, eyebrow, eventKey, scopeKey }: Props) {
  const { t } = useUiLanguage();
  const reducedMotion = useReducedMotionPreference();
  const [plan, setPlan] = useState(() => celebrationPlan({ firstPresentation: false, reducedMotion: false }));
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reducedMotion === null) return;
    let mounted = true;
    let animation: Animated.CompositeAnimation | undefined;
    void claimCelebrationEvent(eventKey, scopeKey).then((firstPresentation) => {
      if (!mounted) return;
      const next = celebrationPlan({ firstPresentation, reducedMotion });
      setPlan(next);
      progress.setValue(next.animate ? 0 : 1);
      if (next.feedback) void playFeedback('complete').catch(() => undefined);
      if (next.animate) {
        animation = Animated.timing(progress, {
          duration: 780,
          easing: Easing.out(Easing.back(1.35)),
          toValue: 1,
          useNativeDriver: true,
        });
        animation.start();
      }
    }).catch(() => undefined);
    return () => { mounted = false; animation?.stop(); };
  }, [eventKey, progress, reducedMotion, scopeKey]);

  return (
    <View accessibilityLabel={t('ma.celebration.correct', { score: String(score) })} style={styles.header}>
      {plan.particles ? <View pointerEvents="none" style={styles.confetti}>
        {PARTICLES.map((particle, index) => (
          <Animated.View
            key={`${particle.x}:${particle.y}`}
            style={[
              styles.particle,
              { backgroundColor: particle.color },
              {
                opacity: progress.interpolate({ inputRange: [0, 0.18, 1], outputRange: [0, 1, 0] }),
                transform: [
                  { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, particle.x] }) },
                  { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, particle.y] }) },
                  { rotate: `${index * 32}deg` },
                ],
              },
            ]}
          />
        ))}
      </View> : null}
      <Animated.View style={{ transform: [
        { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
        { scale: progress.interpolate({ inputRange: [0, 0.72, 1], outputRange: [0.45, 1.18, 1] }) },
      ] }}>
        <TalkitoIcon name="trophy" size={48} />
      </Animated.View>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.score}>{score}%</Text>
      <Text style={styles.scoreLabel}>{t('ma.celebration.accuracy')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 7 },
  confetti: { position: 'absolute', top: 24, left: '50%', width: 1, height: 1 },
  particle: { position: 'absolute', width: 9, height: 15, borderRadius: 3 },
  eyebrow: { color: colors.muted, fontFamily: fontFamilies.extrabold, fontSize: 17, textAlign: 'center' },
  scoreLabel: { color: colors.muted, fontSize: 14, textAlign: 'center', marginTop: -5 },
  score: { color: colors.sunText, fontFamily: fontFamilies.black, fontSize: 40, textAlign: 'center' },
});
