import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { ActionButton } from '@/components/ActionButton';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { playFeedback } from './feedback';
import { useReducedMotionPreference } from './useReducedMotion';

export function StreakMilestoneModal({ streak, busy, error, onAcknowledge }: { streak: number | null; busy: boolean; error?: string | null; onAcknowledge: () => void }) {
  const reducedMotion = useReducedMotionPreference();
  const [entrance] = useState(() => new Animated.Value(0));
  const celebrated = useRef<number | null>(null);
  useEffect(() => {
    if (!streak || reducedMotion === null || celebrated.current === streak) return;
    celebrated.current = streak;
    entrance.setValue(reducedMotion ? 1 : 0);
    if (!reducedMotion) Animated.timing(entrance, { duration: 450, easing: Easing.out(Easing.back(1.2)), toValue: 1, useNativeDriver: true }).start();
    void playFeedback('achievement');
  }, [entrance, reducedMotion, streak]);
  return (
    <Modal animationType={reducedMotion === false ? 'fade' : 'none'} onRequestClose={() => undefined} transparent visible={streak !== null}>
      <View style={styles.backdrop}><Animated.View accessibilityViewIsModal style={[styles.card, { opacity: entrance, transform: [{ scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
        <View style={styles.icon}><TalkitoIcon name="streak-flame" size={82} /></View><Text accessibilityRole="header" style={styles.title}>{streak} dias seguidos!</Text>
        <Text style={styles.body}>Sua constância está construindo fluência. Continue assim!</Text>
        <ActionButton busy={busy} busyLabel="Salvando..." errorMessage={error ?? undefined} fullWidth label="Vamos nessa!" onPress={onAcknowledge} />
      </Animated.View></View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, padding: 24, justifyContent: 'center', backgroundColor: 'rgba(29,24,18,0.52)' },
  card: { padding: 24, gap: 14, alignItems: 'center', borderRadius: radii.large, backgroundColor: colors.background, borderWidth: 2, borderColor: colors.sunLine },
  icon: { width: 116, height: 116, alignItems: 'center', justifyContent: 'center', borderRadius: 58, backgroundColor: colors.sunSoft }, title: { color: colors.text, fontSize: 25, fontWeight: '900', textAlign: 'center' }, body: { color: colors.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' },
});
