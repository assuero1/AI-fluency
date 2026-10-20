/** Declarative constants consumed by the web/mobile TypeScript rules and mirrored
 * by migration 0013. Golden-vector tests fail if the SQL ruleset version drifts. */
export const FLASHCARD_RULESET_VERSION = 'flashcards-v3' as const;
export const FLASHCARD_LEARNING_STEPS_DAYS = [1, 3] as const;
export const FLASHCARD_SRS_LIMITS = {
  minimumEase: 1.3,
  maximumEase: 2.8,
  maximumIntervalDays: 365,
  leechLapseThreshold: 4,
  responseTargetMs: { target_to_native: 3_000, native_to_target: 4_000, cloze: 6_000, listening: 7_000 },
} as const;
export const FLASHCARD_QUEST_CATALOG = [
  { key: 'finish_conversation', target: 1, xpAward: 10 },
  { key: 'finish_training', target: 1, xpAward: 10 },
  { key: 'sharp_training', target: 80, xpAward: 15 },
  { key: 'learn_words', target: 3, xpAward: 10 },
  { key: 'practice_minutes', target: 15, xpAward: 15 },
  { key: 'clear_queue', target: 1, xpAward: 15 },
] as const;
export const FLASHCARD_QUESTS_PER_DAY = 3;
export const FLASHCARD_ACHIEVEMENT_THRESHOLDS = {
  first_conversation: 1, conversations_10: 10, conversations_50: 50,
  words_25: 25, words_200: 200, consolidated_50: 50,
  streak_3: 3, streak_7: 7, streak_30: 30, training_score_90: 90,
  new_words_25: 25, senses_5: 5, comeback_days: 7,
} as const;
