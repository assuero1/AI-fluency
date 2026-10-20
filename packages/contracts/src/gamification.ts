export type ComboState = {
  streak: number;
  maxStreak: number;
  onFire: boolean;
  justBroke: boolean;
};

export type FeedbackPreferences = {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
};

export function initialComboState(): ComboState {
  return { streak: 0, maxStreak: 0, onFire: false, justBroke: false };
}

export function comboAfterAnswer(state: ComboState, wasCorrect: boolean): ComboState {
  if (wasCorrect) {
    const streak = state.streak + 1;
    return {
      streak,
      maxStreak: Math.max(state.maxStreak, streak),
      onFire: streak >= 5,
      justBroke: false,
    };
  }
  return { streak: 0, maxStreak: state.maxStreak, onFire: false, justBroke: state.streak > 0 };
}

export function normalizeFeedbackPreferences(value: unknown): FeedbackPreferences {
  if (!value || typeof value !== 'object') return { soundEnabled: true, hapticsEnabled: true };
  const candidate = value as Partial<FeedbackPreferences>;
  return {
    soundEnabled: typeof candidate.soundEnabled === 'boolean' ? candidate.soundEnabled : true,
    hapticsEnabled: typeof candidate.hapticsEnabled === 'boolean' ? candidate.hapticsEnabled : true,
  };
}

export function enabledFeedbackChannels(preferences: FeedbackPreferences) {
  return { sound: preferences.soundEnabled, haptics: preferences.hapticsEnabled };
}
