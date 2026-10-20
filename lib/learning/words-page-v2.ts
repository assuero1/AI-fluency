import type { DailyQueueSummary } from './flashcard-contracts';
import type { WordFilter, WordListItem } from './words';
import { WORDS_PAGE_SIZE } from './pagination';

export type WordsPageV2Summary = {
  totalWords: number;
  totalUses: number;
  weeklyNew: number;
  toReview: number;
  correctedWords: number;
  newWords: number;
  learningWords: number;
  reviewWords: number;
  difficultWords: number;
  strongWords: number;
  unusedWords: number;
};

export type WordsPageV2Payload = {
  words: WordListItem[];
  page: number;
  totalPages: number;
  totalFiltered: number;
  summary: WordsPageV2Summary;
  dailyQueue: DailyQueueSummary;
  revision?: number;
};

type WordsPageV2DataSource = {
  getWordsPageV2<TResult>(input: {
    nativeLanguageCode?: import("@talkito/contracts").NativeLanguageCode;
    profileId: string;
    filter: WordFilter;
    query: string;
    page: number;
    pageSize: number;
  }): Promise<TResult>;
};

export async function fetchWordsPageV2(
  input: { nativeLanguageCode?: import("@talkito/contracts").NativeLanguageCode; profileId: string; filter: WordFilter; query: string; page: number },
  dataSource: WordsPageV2DataSource,
): Promise<WordsPageV2Payload> {
  const result = await dataSource.getWordsPageV2<WordsPageV2Payload>({
    ...(input.nativeLanguageCode ? { nativeLanguageCode: input.nativeLanguageCode } : {}),
    profileId: input.profileId,
    filter: input.filter,
    query: normalizeWordsPageQuery(input.query),
    page: normalizePage(input.page),
    pageSize: WORDS_PAGE_SIZE,
  });
  assertWordsPagePayload(result);
  return result;
}

export function normalizeWordsPageQuery(value: string) {
  return value.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 80);
}

function normalizePage(value: number) {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

function assertWordsPagePayload(value: WordsPageV2Payload): asserts value is WordsPageV2Payload {
  if (!value || !Array.isArray(value.words)) throw new Error('Invalid words page response.');
  if (value.words.length > WORDS_PAGE_SIZE) throw new Error(`Words datasource returned more than ${WORDS_PAGE_SIZE} rows.`);
  if (!Number.isInteger(value.page) || value.page < 1) throw new Error('Invalid words page number.');
  if (!Number.isInteger(value.totalPages) || value.totalPages < 1) throw new Error('Invalid words page count.');
  if (!Number.isInteger(value.totalFiltered) || value.totalFiltered < 0) throw new Error('Invalid words result count.');
  if (!value.summary || !value.dailyQueue) throw new Error('Incomplete words aggregate response.');
}

