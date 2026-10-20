import { interfaceLocaleFor, normalizeNativeLanguage, translateUi } from '@talkito/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { useReducedMotionPreference } from '@/features/gamification/useReducedMotion';
import { fontFamilies } from '@/theme/typography';

const mascot = require('../../assets/images/mascot-illustrated-v4.png');
const background = require('../../assets/images/startup-language-background-v2.png');

/** Native splash hands off only after this scene has laid out and its images have loaded. */
export function StartupSplash({ ready, fontsReady, onVisible, onFinished }: {
  ready: boolean;
  fontsReady: boolean;
  onVisible: () => void;
  onFinished: () => void;
}) {
  const startupLabel = translateUi(interfaceLocaleFor(normalizeNativeLanguage(Intl.DateTimeFormat().resolvedOptions().locale)), 'ma.common.starting');
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotionPreference();
  const [laidOut, setLaidOut] = useState(false);
  const [mascotLoaded, setMascotLoaded] = useState(false);
  const [backgroundLoaded, setBackgroundLoaded] = useState(false);
  const [assetTimeout, setAssetTimeout] = useState(false);
  const [minimumElapsed, setMinimumElapsed] = useState(false);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const visible = laidOut && ((mascotLoaded && backgroundLoaded) || assetTimeout);
  const [entrance] = useState(() => new Animated.Value(0));
  const [float] = useState(() => new Animated.Value(0));
  const [opacity] = useState(() => new Animated.Value(1));
  const finishing = useRef(false);
  const markLaidOut = useCallback(() => setLaidOut(true), []);

  useEffect(() => {
    const timer = setTimeout(() => setAssetTimeout(true), 2500);
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []);

  useEffect(() => {
    if (!visible) return;
    onVisible();
    const timer = setTimeout(() => setMinimumElapsed(true), 1200);
    return () => clearTimeout(timer);
  }, [visible, onVisible]);

  useEffect(() => {
    if (!visible || reducedMotion === null) return;
    if (reducedMotion) { entrance.setValue(1); return; }
    const animation = Animated.timing(entrance, { toValue: 1, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [visible, reducedMotion, entrance]);

  useEffect(() => {
    if (!visible || !active || reducedMotion !== false) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(float, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(float, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    animation.start();
    return () => { animation.stop(); float.setValue(0); };
  }, [visible, active, reducedMotion, float]);

  useEffect(() => {
    if (!ready || !minimumElapsed || !active || finishing.current) return;
    finishing.current = true;
    const animation = Animated.timing(opacity, { toValue: 0, duration: reducedMotion === false ? 240 : 0, useNativeDriver: true });
    animation.start(({ finished }) => { if (finished) onFinished(); });
    return () => { animation.stop(); finishing.current = false; };
  }, [ready, minimumElapsed, active, reducedMotion, opacity, onFinished]);

  const mascotSize = Math.min(width * 0.608, height * 0.352, 272);
  return (
    <Animated.View onLayout={markLaidOut} style={[styles.root, { opacity }]} accessibilityViewIsModal importantForAccessibility="yes">
      <StatusBar style="dark" />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ scale: float.interpolate({ inputRange: [0, 1], outputRange: [1.03, 1.06] }) }] }]}>
        <Image accessible={false} source={background} resizeMode="contain" style={styles.background} onLoadEnd={() => setBackgroundLoaded(true)} />
      </Animated.View>
      <View style={styles.center} accessible accessibilityLabel={startupLabel} accessibilityRole="progressbar">
        <Animated.View style={{ transform: [{ translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -9] }) }, { scale: reducedMotion === false ? entrance.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) : 1 }] }}>
          <Image accessible={false} source={mascot} resizeMode="contain" style={{ width: mascotSize, height: mascotSize }} onLoadEnd={() => setMascotLoaded(true)} />
        </Animated.View>
        <Animated.View style={{ opacity: reducedMotion === false ? entrance : 1, transform: [{ translateY: reducedMotion === false ? entrance.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) : 0 }] }}>
          <Text style={[styles.name, fontsReady && { fontFamily: fontFamilies.celebration }]}>Talkito</Text>
          <View style={styles.dots}>
            {[0, 1, 2].map((index) => <Animated.View key={index} style={[styles.dot, { opacity: float.interpolate({ inputRange: [0, 0.5, 1], outputRange: index === 1 ? [0.4, 1, 0.4] : [1, 0.4, 1] }), transform: [{ scale: float.interpolate({ inputRange: [0, 1], outputRange: index === 1 ? [0.8, 1.15] : [1.15, 0.8] }) }] }]} />)}
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 1000, backgroundColor: '#FFF8E8' },
  background: { width: '100%', height: '100%' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 48 },
  name: { fontSize: 54, fontWeight: '500', color: '#194D32', textAlign: 'center', marginTop: -18, letterSpacing: -1.5 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 9, marginTop: 26 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#52C13F' },
});
