import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { Animated, AppState, Easing, StyleSheet, View, type AppStateStatus } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { createAchievementToastDeliveryController, type AchievementToastPresentation } from './achievements';
import { playFeedback } from './feedback';
import { useReducedMotionPreference } from './useReducedMotion';

export type AchievementUnlock = { key: string; title: string; description: string };
export const acknowledgeTransientAchievement = async () => undefined;

export function AchievementToast({ achievements, scopeKey, onPresented }: { achievements: AchievementUnlock[]; scopeKey?: string; onPresented: (item: AchievementUnlock) => Promise<unknown> | void }) {
  const [presentation, setPresentation] = useState<AchievementToastPresentation | null>(null);
  const [delivery] = useState(() => createAchievementToastDeliveryController({
    consumePresented: onPresented,
    publish: setPresentation,
  }));
  const isFocused = useIsFocused();
  const [appState, setAppState] = useState<AppStateStatus>(AppState.currentState);
  const reducedMotion = useReducedMotionPreference();
  const [entrance] = useState(() => new Animated.Value(0));
  const normalizedScopeKey = scopeKey ?? 'anonymous';
  const canPresent = isFocused && appState === 'active';
  const current = canPresent && presentation?.scopeKey === normalizedScopeKey ? presentation.item : null;

  useFocusEffect(useCallback(() => () => { void delivery.cancel(); }, [delivery]));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') void delivery.cancel();
      setAppState(nextState);
    });
    return () => subscription.remove();
  }, [delivery]);

  useEffect(() => {
    if (!canPresent) {
      void delivery.cancel();
      return;
    }
    let cancelled = false;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      try { await delivery.start(achievements, normalizedScopeKey); }
      catch { if (!cancelled) recoveryTimer = setTimeout(() => { void start(); }, 1_000); }
    };
    void start();
    return () => {
      cancelled = true;
      if (recoveryTimer) clearTimeout(recoveryTimer);
      void delivery.cancel();
    };
  }, [achievements, canPresent, delivery, normalizedScopeKey]);

  useEffect(() => {
    if (!canPresent || !current || reducedMotion === null) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    entrance.setValue(reducedMotion ? 1 : 0);
    if (!reducedMotion) Animated.timing(entrance, { duration: 450, easing: Easing.out(Easing.back(1.2)), toValue: 1, useNativeDriver: true }).start();
    void playFeedback('achievement');
    const acknowledge = async () => {
      try { await delivery.acknowledgeCurrent(presentation?.claimId); }
      catch { if (!cancelled) retryTimer = setTimeout(() => { void acknowledge(); }, 1_000); }
    };
    const timer = setTimeout(() => { void acknowledge(); }, 4_200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      entrance.stopAnimation();
    };
  }, [canPresent, current, delivery, entrance, presentation?.claimId, reducedMotion]);

  if (!current) return null;
  return (
    <Animated.View accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.toast, { opacity: entrance, transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }, { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
      <View style={styles.icon}><TalkitoIcon name="trophy" size={42} /></View>
      <View style={styles.copy}><Text style={styles.title}>Conquista desbloqueada: {current.title}</Text><Text style={styles.description}>{current.description}</Text></View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: { position: 'absolute', zIndex: 20, left: 18, right: 18, bottom: 86, minHeight: 82, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line, shadowColor: colors.text, shadowOpacity: 0.18, shadowRadius: 12, elevation: 8 },
  icon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, backgroundColor: colors.sunSoft }, copy: { flex: 1, gap: 3 }, title: { color: colors.text, fontSize: 15, fontWeight: '900' }, description: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
