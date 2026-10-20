import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { getConnectivitySnapshot, subscribeConnectivity } from '@/network/connectivity';

export function OfflineBanner() {
  const { t } = useUiLanguage();
  const connectivity = useSyncExternalStore(subscribeConnectivity, getConnectivitySnapshot, getConnectivitySnapshot);
  if (!connectivity.isOffline) return null;
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.banner}>
      <Text style={styles.text}>{t('common.offlineContent')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { paddingHorizontal: 16, paddingVertical: 9, backgroundColor: '#805900' },
  text: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', textAlign: 'center' },
});
