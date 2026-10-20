import { Vibration } from 'react-native';
import type { AudioSource } from 'expo-audio';
import { enabledFeedbackChannels } from '@talkito/contracts';

import { audioCoordinator } from '@/audio/AudioCoordinator';
import { loadFeedbackPreferences } from './preferences';

export type FeedbackKind = 'correct' | 'wrong' | 'goal' | 'complete' | 'achievement' | 'combo_1' | 'combo_2' | 'combo_3' | 'combo_4' | 'combo_5';

const SOURCES: Record<FeedbackKind, AudioSource> = {
  correct: require('../../../assets/sounds/correct.wav'),
  wrong: require('../../../assets/sounds/wrong.wav'),
  goal: require('../../../assets/sounds/goal.wav'),
  complete: require('../../../assets/sounds/complete.wav'),
  achievement: require('../../../assets/sounds/achievement.wav'),
  combo_1: require('../../../assets/sounds/combo-1.wav'),
  combo_2: require('../../../assets/sounds/combo-2.wav'),
  combo_3: require('../../../assets/sounds/combo-3.wav'),
  combo_4: require('../../../assets/sounds/combo-4.wav'),
  combo_5: require('../../../assets/sounds/combo-5.wav'),
};

const VIBRATIONS: Record<FeedbackKind, number | number[]> = {
  correct: [18, 40, 18], combo_1: 18, combo_2: 20, combo_3: 22, combo_4: 26, combo_5: [20, 35, 28],
  wrong: [30, 50, 30], goal: [20, 45, 20, 45, 35], complete: [20, 45, 20, 45, 35], achievement: [20, 50, 20, 50, 40],
};

export function feedbackForCombo(streak: number): FeedbackKind {
  if (streak <= 0) return 'correct';
  return `combo_${Math.min(5, streak)}` as FeedbackKind;
}

export async function playFeedback(kind: FeedbackKind) {
  const preferences = await loadFeedbackPreferences();
  const channels = enabledFeedbackChannels(preferences);
  if (channels.haptics) Vibration.vibrate(VIBRATIONS[kind]);
  if (channels.sound) {
    try { await audioCoordinator.playCosmetic(SOURCES[kind]); } catch { /* feedback is cosmetic */ }
  }
}
