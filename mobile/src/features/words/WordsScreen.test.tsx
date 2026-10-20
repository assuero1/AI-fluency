import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSpeechGenerationCoordinator, interruptSpeechGeneration, runSpeechGeneration } from '../../audio/speech-generation';

import {
  createPronunciationController,
  initialWordsControls,
  keepPreviousWordsPage,
  reduceWordsControls,
  resolveWordsViewState,
  runLatestPronunciation,
  transitionWordsPagination,
  type WordsPaginationState,
} from './controller';

const featureDirectory = decodeURIComponent(new URL('.', import.meta.url).pathname).replace(/\/$/, '');
const screen = readFileSync(`${featureDirectory}/WordsScreen.tsx`, 'utf8');

describe('WordsScreen structural contract without a React Native renderer', () => {
  it('keeps FlatList as the only vertical scroll and wires confirmed page scroll to the top', () => {
    expect(screen).toContain('<FlatList');
    expect(screen).not.toMatch(/<ScrollView(?![^>]*\bhorizontal\b)/);
    expect(screen).toContain('scrollToOffset({ animated: true, offset: 0 })');
    expect(screen).toContain('interruptSynthesizedSpeech');
    expect(readFileSync(`${featureDirectory}/WordRow.tsx`, 'utf8')).toContain('memo(');
  });

  it('does not bulk synthesize pronunciations or prefetch unmeasured pages', () => {
    expect(screen).not.toContain('Promise.all');
    expect(screen).not.toContain('prefetchQuery');
  });
});

describe('WordsScreen controls', () => {
  it('resets page on search, submitted query and filter changes while page navigation preserves criteria', () => {
    const onPageTwo = { ...initialWordsControls, filter: 'recent' as const, search: ' book ', queryText: 'book', page: 2 };
    expect(reduceWordsControls(onPageTwo, { type: 'search-changed', value: 'books' })).toEqual({ ...onPageTwo, search: 'books', page: 1 });
    expect(reduceWordsControls(onPageTwo, { type: 'search-submitted' })).toEqual({ ...onPageTwo, queryText: 'book', page: 1 });
    expect(reduceWordsControls(onPageTwo, { type: 'filter-changed', filter: 'review' })).toEqual({ ...onPageTwo, filter: 'review', page: 1 });
    expect(reduceWordsControls(onPageTwo, { type: 'page-changed', page: 3 })).toEqual({ ...onPageTwo, page: 3 });
  });

  it('preserves the previous page during loading and only shows empty after a completed response', () => {
    const previous = { words: [{ id: 'old-page' }], page: 1 };
    expect(keepPreviousWordsPage(previous)).toBe(previous);
    expect(resolveWordsViewState({ hasData: true, isFetching: true, isPlaceholderData: true, isSuccess: true, wordCount: 20 })).toEqual({ isUpdating: true, showEmpty: false });
    expect(resolveWordsViewState({ hasData: true, isFetching: true, isPlaceholderData: false, isSuccess: true, wordCount: 20 })).toEqual({ isUpdating: false, showEmpty: false });
    expect(resolveWordsViewState({ hasData: false, isFetching: true, isPlaceholderData: false, isSuccess: false, wordCount: 0 }).showEmpty).toBe(false);
    expect(resolveWordsViewState({ hasData: true, isFetching: false, isPlaceholderData: false, isSuccess: true, wordCount: 0 }).showEmpty).toBe(true);
  });

  it('requests scroll only after a different page is confirmed, never for placeholder or same-page refetch', () => {
    let pagination: WordsPaginationState = { confirmedPage: 1, pendingPage: null, requestedPage: 1 };
    pagination = transitionWordsPagination(pagination, { type: 'page-requested', page: 2 }).state;
    const placeholder = transitionWordsPagination(pagination, { type: 'page-confirmed', page: 1, isPlaceholderData: true });
    expect(placeholder.effect).toBeNull();
    const confirmed = transitionWordsPagination(placeholder.state, { type: 'page-confirmed', page: 2, isPlaceholderData: false });
    expect(confirmed.effect).toBe('scroll-to-top');
    const refetch = transitionWordsPagination(confirmed.state, { type: 'page-confirmed', page: 2, isPlaceholderData: false });
    expect(refetch.effect).toBeNull();
  });
});

describe('WordsScreen pronunciation concurrency', () => {
  it('lets the latest A→B request win before session resolution and prevents stale finally from clearing B', async () => {
    const controller = createPronunciationController();
    const sessionA = deferred<string | null>();
    const sessionB = deferred<string | null>();
    const playbackB = deferred<void>();
    const speaking: (string | null)[] = [];
    const played: string[] = [];
    const errors: (string | null)[] = [];

    const requestA = runLatestPronunciation({ controller, wordId: 'A', interruptPrevious: () => undefined, getAccessToken: () => sessionA.promise, play: async () => { played.push('A'); }, onError: (error) => errors.push(error), onSpeakingChange: (id) => speaking.push(id) });
    const requestB = runLatestPronunciation({ controller, wordId: 'B', interruptPrevious: () => undefined, getAccessToken: () => sessionB.promise, play: async () => { played.push('B'); await playbackB.promise; }, onError: (error) => errors.push(error), onSpeakingChange: (id) => speaking.push(id) });

    sessionB.resolve('token-b');
    await Promise.resolve();
    await Promise.resolve();
    expect(played).toEqual(['B']);
    expect(speaking.at(-1)).toBe('B');

    sessionA.resolve('token-a');
    await requestA;
    expect(played).toEqual(['B']);
    expect(speaking.at(-1)).toBe('B');

    playbackB.resolve();
    await requestB;
    expect(speaking).toEqual(['A', 'B', null]);
    expect(errors).toEqual([null, null]);
  });

  it('does not let an older failure replace the current request error or busy state', async () => {
    const controller = createPronunciationController();
    const sessionA = deferred<string | null>();
    const playbackB = deferred<void>();
    const speaking: (string | null)[] = [];
    const errors: (string | null)[] = [];
    const requestA = runLatestPronunciation({ controller, wordId: 'A', interruptPrevious: () => undefined, getAccessToken: () => sessionA.promise, play: async () => undefined, onError: (error) => errors.push(error), onSpeakingChange: (id) => speaking.push(id) });
    const requestB = runLatestPronunciation({ controller, wordId: 'B', interruptPrevious: () => undefined, getAccessToken: async () => 'token-b', play: () => playbackB.promise, onError: (error) => errors.push(error), onSpeakingChange: (id) => speaking.push(id) });

    sessionA.reject(new Error('falha antiga'));
    await requestA;
    expect(speaking.at(-1)).toBe('B');
    expect(errors).toEqual([null, null]);
    playbackB.resolve();
    await requestB;
    expect(speaking.at(-1)).toBeNull();
  });

  it('invalidates A in the real speech-generation boundary before B awaits its session', async () => {
    const pronunciation = createPronunciationController();
    const speech = createSpeechGenerationCoordinator();
    const synthesisA = deferred<string>();
    const sessionB = deferred<string | null>();
    const events: string[] = [];
    let signalA: AbortSignal | undefined;
    const requestA = runSpeechGeneration(
      speech,
      'word:A',
      (signal) => { signalA = signal; events.push('A-tts-entered'); return synthesisA.promise; },
      async () => { events.push('A-audio-started'); },
    );

    const requestB = runLatestPronunciation({
      controller: pronunciation,
      wordId: 'B',
      interruptPrevious: () => interruptSpeechGeneration(speech, () => { events.push('global-audio-stopped'); }),
      getAccessToken: () => sessionB.promise,
      play: async () => {
        await runSpeechGeneration(speech, 'word:B', async () => 'audio-B', async () => { events.push('B-audio-started'); });
      },
      onError: () => undefined,
      onSpeakingChange: (id) => events.push(`speaking:${id}`),
    });

    expect(signalA?.aborted).toBe(true);
    expect(events).toEqual(['A-tts-entered', 'global-audio-stopped', 'speaking:B']);
    synthesisA.resolve('audio-A');
    await expect(requestA).resolves.toBe(false);
    expect(events).not.toContain('A-audio-started');
    expect(events).not.toContain('B-audio-started');

    sessionB.resolve('token-b');
    await requestB;
    expect(events).toEqual(['A-tts-entered', 'global-audio-stopped', 'speaking:B', 'B-audio-started', 'speaking:null']);
  });

  it('keeps a normal B request playable after immediate invalidation', async () => {
    const pronunciation = createPronunciationController();
    const speech = createSpeechGenerationCoordinator();
    const events: string[] = [];
    await runLatestPronunciation({
      controller: pronunciation,
      wordId: 'B',
      interruptPrevious: () => interruptSpeechGeneration(speech, () => { events.push('global-audio-stopped'); }),
      getAccessToken: async () => 'token-b',
      play: async () => {
        await runSpeechGeneration(speech, 'word:B', async () => 'audio-B', async () => { events.push('B-audio-started'); });
      },
      onError: () => undefined,
      onSpeakingChange: (id) => events.push(`speaking:${id}`),
    });
    expect(events).toEqual(['global-audio-stopped', 'speaking:B', 'B-audio-started', 'speaking:null']);
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, reject, resolve };
}
