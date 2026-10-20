import { LanguageProvider } from '@/i18n/LanguageProvider';
import { useCallback, useEffect, useState } from 'react';
import { AppState, View, Text, Pressable } from 'react-native';
import { router, Stack } from 'expo-router';
import { loadAsync, useFonts } from 'expo-font';
import { useKeepAwake } from 'expo-keep-awake';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { focusManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';

import { mobileQueryClient } from '@/api/query-client';
import { bindAuthRefreshToAppState } from '@/auth/client';
import { LearningSessionProvider, useLearningSession } from '@/auth/learning-session';
import { BillingLifecycle } from '@/billing/use-billing';
import { OfflineBanner } from '@/components/OfflineBanner';
import { StartupSplash } from '@/components/StartupSplash';
import { getConnectivitySnapshot, initializeConnectivity, subscribeConnectivity } from '@/network/connectivity';
import { createConnectivityBridge } from '@/network/policy';
import { notificationRoute } from '@/notifications/policy';
import { configureNotificationPresentation } from '@/notifications/reminder';
import { talkitoFontAssets } from '@/theme/typography';

void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 160, fade: true });

export default function RootLayout() {
  const [startupFinished, setStartupFinished] = useState(false);
  const revealStartup = useCallback(() => SplashScreen.hide(), []);
  const finishStartup = useCallback(() => setStartupFinished(true), []);
  const [fontsLoaded, fontError] = useFonts(talkitoFontAssets);
  const [fontLoadTimedOut, setFontLoadTimedOut] = useState(false);
  const fontLoadSettled = fontsLoaded || Boolean(fontError) || fontLoadTimedOut;
  const [fontRecovered, setFontRecovered] = useState(false);
  const [retryingFonts, setRetryingFonts] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFontLoadTimedOut(true), 10000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    configureNotificationPresentation();
    const publishConnectivity = createConnectivityBridge((online) => onlineManager.setOnline(online));
    const unbindOnlineManager = subscribeConnectivity(() => publishConnectivity(getConnectivitySnapshot()));
    publishConnectivity(getConnectivitySnapshot());
    const unbindConnectivity = initializeConnectivity();
    const unbindAuth = bindAuthRefreshToAppState();
    const subscription = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
    const openedNotificationIds = new Set<string>();
    const openNotification = (response: Notifications.NotificationResponse | null) => {
      const identifier = response?.notification.request.identifier;
      if (identifier && openedNotificationIds.has(identifier)) return;
      const route = notificationRoute(response?.notification.request.content.data);
      if (route) {
        if (identifier) openedNotificationIds.add(identifier);
        router.push(route);
      }
    };
    const notificationSubscription = Notifications.addNotificationResponseReceivedListener(openNotification);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (!response) return;
      openNotification(response);
      return Notifications.clearLastNotificationResponseAsync();
    });
    focusManager.setFocused(AppState.currentState === 'active');
    return () => {
      subscription.remove();
      notificationSubscription.remove();
      focusManager.setFocused(undefined);
      unbindOnlineManager();
      unbindConnectivity();
      unbindAuth();
    };
  }, []);

  const fontRecovery = <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 16, backgroundColor: '#FAF8F3' }}><Text accessibilityRole="header" style={{ fontSize: 24, color: '#194D32' }}>Vamos tentar abrir novamente</Text><Text style={{ fontSize: 16, lineHeight: 24 }}>A interface demorou para carregar. Toque abaixo para tentar novamente.</Text><Pressable accessibilityRole="button" disabled={retryingFonts} onPress={() => { setRetryingFonts(true); void loadAsync(talkitoFontAssets).then(() => setFontRecovered(true)).catch(() => undefined).finally(() => setRetryingFonts(false)); }} style={{ minHeight: 52, justifyContent: 'center', alignItems: 'center', borderRadius: 16, backgroundColor: '#246B46' }}><Text style={{ color: '#FFFFFF', fontSize: 16 }}>{retryingFonts ? 'Carregando…' : 'Tentar novamente'}</Text></Pressable></View>;

  return (
    <View style={{ flex: 1, backgroundColor: '#FFF8E8' }}>
    {fontLoadSettled ? (!fontsLoaded && !fontRecovered ? fontRecovery : <QueryClientProvider client={mobileQueryClient}>
      <LearningSessionProvider>
        <LanguageProvider><BillingLifecycle><ScopedApplication /></BillingLifecycle></LanguageProvider>
      </LearningSessionProvider>
    </QueryClientProvider>) : null}
    {!startupFinished ? <StartupSplash ready={fontLoadSettled} fontsReady={fontsLoaded || fontRecovered} onVisible={revealStartup} onFinished={finishStartup} /> : null}
    </View>
  );
}

function ScopedApplication() {
  useKeepAwake('talkito-active-use', { suppressDeactivateWarnings: true });
  const { scope, session } = useLearningSession();
  const scopeKey = scope ? `${scope.userId}:${scope.profileId}:${scope.nativeLanguageCode ?? 'pt-BR'}:${scope.languageSettingsVersion ?? 1}` : session?.user.id ? `resolving:${session.user.id}` : 'signed-out';
  return <View key={scopeKey} style={{ flex: 1 }}>
    <StatusBar style="dark" />
    <OfflineBanner />
    <Stack screenOptions={{ headerShown: false }} />
  </View>;
}
