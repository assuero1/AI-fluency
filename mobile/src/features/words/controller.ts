import { translateUi, type InterfaceLocale, type WordFilter } from '@talkito/contracts';

export type WordsControlsState = {
  filter: WordFilter;
  search: string;
  queryText: string;
  page: number;
};

export const initialWordsControls: WordsControlsState = { filter: 'all', search: '', queryText: '', page: 1 };

export type WordsControlsEvent =
  | { type: 'search-changed'; value: string }
  | { type: 'search-submitted' }
  | { type: 'filter-changed'; filter: WordFilter }
  | { type: 'page-changed'; page: number };

export function reduceWordsControls(state: WordsControlsState, event: WordsControlsEvent): WordsControlsState {
  if (event.type === 'search-changed') return { ...state, search: event.value, page: 1 };
  if (event.type === 'search-submitted') return { ...state, queryText: state.search.trim().slice(0, 80), page: 1 };
  if (event.type === 'filter-changed') return { ...state, filter: event.filter, page: 1 };
  return { ...state, page: normalizePage(event.page) };
}

export function keepPreviousWordsPage<T>(previousData: T | undefined) {
  return previousData;
}

export function resolveWordsViewState(input: {
  hasData: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
  isSuccess: boolean;
  wordCount: number;
}) {
  return {
    isUpdating: input.isPlaceholderData,
    showEmpty: input.isSuccess && !input.isPlaceholderData && input.wordCount === 0,
  };
}

export type WordsPaginationState = {
  requestedPage: number;
  confirmedPage: number;
  pendingPage: number | null;
};

export type WordsPaginationEvent =
  | { type: 'page-requested'; page: number }
  | { type: 'page-confirmed'; page: number; isPlaceholderData: boolean };

export type WordsPaginationTransition = {
  state: WordsPaginationState;
  effect: 'scroll-to-top' | null;
};

export function transitionWordsPagination(state: WordsPaginationState, event: WordsPaginationEvent): WordsPaginationTransition {
  if (event.type === 'page-requested') {
    const requestedPage = normalizePage(event.page);
    if (requestedPage === state.requestedPage) return { state, effect: null };
    return { state: { ...state, requestedPage, pendingPage: requestedPage }, effect: null };
  }
  if (event.isPlaceholderData || event.page !== state.requestedPage || event.page !== state.pendingPage) {
    return { state, effect: null };
  }
  return {
    state: { requestedPage: event.page, confirmedPage: event.page, pendingPage: null },
    effect: event.page === state.confirmedPage ? null : 'scroll-to-top',
  };
}

type PronunciationRequest = { generation: number; wordId: string };

export type PronunciationController = {
  begin: (wordId: string) => PronunciationRequest;
  isCurrent: (request: PronunciationRequest) => boolean;
  finish: (request: PronunciationRequest) => boolean;
};

export function createPronunciationController(): PronunciationController {
  let generation = 0;
  let current: PronunciationRequest | null = null;
  return {
    begin(wordId) {
      current = { generation: ++generation, wordId };
      return current;
    },
    isCurrent(request) {
      return current?.generation === request.generation && current.wordId === request.wordId;
    },
    finish(request) {
      if (current?.generation !== request.generation || current.wordId !== request.wordId) return false;
      current = null;
      return true;
    },
  };
}

export async function runLatestPronunciation(input: {
  controller: PronunciationController;
  wordId: string;
  interruptPrevious: () => void;
  getAccessToken: () => Promise<string | null>;
  play: (accessToken: string) => Promise<boolean | void>;
  onSpeakingChange: (wordId: string | null) => void;
  onError: (message: string | null) => void;
  locale?: InterfaceLocale;
}) {
  const request = input.controller.begin(input.wordId);
  input.interruptPrevious();
  input.onSpeakingChange(input.wordId);
  input.onError(null);
  try {
    const accessToken = await input.getAccessToken();
    if (!input.controller.isCurrent(request)) return;
    if (!accessToken) throw new Error(translateUi(input.locale ?? 'pt-BR', 'ml.common.sessionExpiredShort'));
    const played = await input.play(accessToken);
    if (played === false) return false;
    return true;
  } catch (error) {
    if (input.controller.isCurrent(request)) {
      input.onError(error instanceof Error ? error.message : translateUi(input.locale ?? 'pt-BR', 'ml.audio.playFailed'));
    }
    return false;
  } finally {
    if (input.controller.finish(request)) input.onSpeakingChange(null);
  }
}

function normalizePage(page: number) {
  return Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
}
