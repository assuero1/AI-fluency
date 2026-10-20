import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { router } from 'expo-router';
import type { QueryClient } from '@tanstack/react-query';

import { clearLearningQueries } from '@/api/invalidate-learning';
import { mobileQueryClient } from '@/api/query-client';
import { learningScopeController } from '@/api/query-keys';
import { audioCoordinator, clearNativeAudioPreloads } from '@/audio/AudioCoordinator';
import { clearPlaybackRateMemory } from '@/audio/audio-state';
import { mobileSpeechCache } from '@/audio/SpeechCache';
import { stopAllSegmentedSpeech } from '@/audio/SegmentedSpeechPlayer';
import { clearFirstPlayingMetrics } from '@/audio/playback-metrics';
import { speechGenerationCoordinator } from '@/audio/speech-generation';
import { getSupabaseClient } from '@/auth/client';
import { clearAllPendingChatMessages } from '@/features/chat/pending-message';
import { clearPendingAchievements } from '@/features/gamification/achievements';
import { clearFeedbackPreferences } from '@/features/gamification/preferences';
import { resetPurchasesIdentity } from '@/billing/purchases';

export async function clearLearningSession(client: QueryClient, userId: string) {
  const results = await Promise.allSettled([
    () => speechGenerationCoordinator.invalidate(),
    () => clearPlaybackRateMemory(userId),
    () => clearFirstPlayingMetrics(),
    () => mobileSpeechCache.invalidateScope({ userId }),
    () => clearLearningQueries(client, userId),
    () => ExpoSpeechRecognitionModule.abort(),
    () => audioCoordinator.stop(),
    () => stopAllSegmentedSpeech(),
    () => clearNativeAudioPreloads(),
    () => clearAllPendingChatMessages(),
    () => clearPendingAchievements({ userId }),
    () => clearFeedbackPreferences(),
    () => resetPurchasesIdentity(),
  ].map(async (cleanup) => cleanup()));
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map((failure) => failure.reason), 'Learning session cleanup incomplete');
}

export async function signOutLearningSession(client: QueryClient = mobileQueryClient) {
  const current = learningScopeController.getSnapshot();
  learningScopeController.endSession();
  try {
    if (current.userId) await clearLearningSession(client, current.userId);
  } catch {
    console.warn('Learning session cleanup incomplete during logout');
  } finally {
    try {
      await getSupabaseClient().auth.signOut({ scope: 'local' });
    } finally {
      router.replace('/');
    }
  }
}
