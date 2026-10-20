import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { type AudioRate } from '@talkito/contracts';

import { getPlaybackRateSnapshot, loadPlaybackRate, subscribePlaybackRate, type PlaybackRateScope } from './audio-state';

export function useScopedPlaybackRate(scope?: PlaybackRateScope | null): AudioRate {
  const userId = scope?.userId;
  const profileId = scope?.profileId;
  const subscribe = useCallback((listener: () => void) => subscribePlaybackRate(
    userId && profileId ? { userId, profileId } : null,
    listener,
  ), [profileId, userId]);
  const getSnapshot = useCallback(() => getPlaybackRateSnapshot(
    userId && profileId ? { userId, profileId } : null,
  ), [profileId, userId]);

  useEffect(() => {
    if (userId && profileId) {
      void loadPlaybackRate({ userId, profileId });
    }
  }, [profileId, userId]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
