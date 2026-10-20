import type { LearningScope } from '../api/query-keys';
import { audioCoordinator, clearNativeAudioPreloads } from './AudioCoordinator';
import { mobileSpeechCache } from './SpeechCache';
import { stopAllSegmentedSpeech } from './SegmentedSpeechPlayer';

export async function clearScopedAudio(scope: LearningScope) {
  mobileSpeechCache.invalidateScope(scope);
  await Promise.all([audioCoordinator.stop(), stopAllSegmentedSpeech(), clearNativeAudioPreloads()]);
}
