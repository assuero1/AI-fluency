import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { PlaybackRateScope } from './audio-state';

// Device preference scoped to both account and language. Never enables itself.
export function useAutoplay(scope: PlaybackRateScope | null) {
  const key = scope ? `talkito:autoplay:v1:${scope.userId}:${scope.profileId}` : null;
  const [preference, setPreference] = useState<{ key: string | null; enabled: boolean }>({ key: null, enabled: false });
  useEffect(() => {
    let active = true;
    if (key) void AsyncStorage.getItem(key).then((value) => { if (active) setPreference({ key, enabled: value === 'true' }); }).catch(() => undefined);
    return () => { active = false; };
  }, [key]);
  async function save(enabled: boolean) {
    if (!key) return;
    await AsyncStorage.setItem(key, String(enabled));
    setPreference({ key, enabled });
  }
  return { enabled: preference.key === key && preference.enabled, save };
}
