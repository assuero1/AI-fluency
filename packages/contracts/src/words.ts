export const wordFilters = ['all', 'recent', 'review', 'corrected'] as const;

export type WordFilter = (typeof wordFilters)[number];
export type WordStrengthLevel = 'new' | 'learning' | 'consolidating' | 'strong';

export type WordsListItem = {
  id: string;
  displayText: string;
  lemma: string;
  translation: string;
  partOfSpeech: string;
  totalUses: number;
  familiarityScore: number;
  firstUsedAt: string;
  lastUsedAt: string;
  reviewDueAt: string;
  reviewIntervalDays: number;
  reviewEase: number;
  reviewStreak: number;
  lapseCount: number;
  lastReviewedAt: string;
  lastRating: 'forgot' | 'hard' | 'good' | 'easy' | '';
  averageResponseTimeMs: number;
  reviewState: 'new' | 'learning' | 'review' | 'difficult' | 'suspended';
  reviewVersion: string;
  occurrenceCount: number;
  correctionCount: number;
  needsReview: boolean;
  correctUses: number;
  conversationCount: number;
  strengthScore: number;
  strengthLevel: WordStrengthLevel;
};

export type WordsSummaryData = {
  totalWords: number;
  totalUses: number;
  weeklyNew: number;
  weeklyGoal: number;
  toReview: number;
  correctedWords: number;
  newWords: number;
  learningWords: number;
  reviewWords: number;
  difficultWords: number;
  strongWords: number;
  unusedWords: number;
};

export type WordsData = {
  filter: WordFilter;
  languageCode: string;
  query: string;
  words: WordsListItem[];
  page: number;
  totalPages: number;
  totalFiltered: number;
  dailyQueue: { dueCount: number; newCount: number } | null;
  summary: WordsSummaryData;
};

export type WordsResponse = WordsData & { ok: true };
