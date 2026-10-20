import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => {
  const events: string[] = [];
  const preloaded: string[] = [];
  const statusListeners = new Map<number, (status: Record<string, unknown>) => void>();
  let id = 0;
  const createAudioPlayer = vi.fn(() => {
    const playerId = ++id;
    events.push(`create:${playerId}`);
    return {
      addListener: vi.fn((_event, listener: (status: Record<string, unknown>) => void) => {
        statusListeners.set(playerId, listener);
        return { remove: () => { statusListeners.delete(playerId); events.push(`remove:${playerId}`); } };
      }),
      setPlaybackRate: vi.fn(),
      seekTo: vi.fn(async () => undefined),
      play: vi.fn(() => events.push(`play:${playerId}`)),
      pause: vi.fn(() => events.push(`pause:${playerId}`)),
      release: vi.fn(() => events.push(`release:${playerId}`)),
    };
  });
  return {
    events,
    preloaded,
    emitLatest(status: Record<string, unknown>) {
      statusListeners.get(id)?.(status);
    },
    createAudioPlayer,
    setAudioModeAsync: vi.fn(async () => undefined),
    preload: vi.fn(async (source: string | { uri?: string }) => {
      const uri = typeof source === 'string' ? source : source.uri;
      if (uri && !preloaded.includes(uri)) preloaded.push(uri);
    }),
    clearPreloadedSource: vi.fn(async (source: string | { uri?: string }) => {
      const uri = typeof source === 'string' ? source : source.uri;
      if (!uri) return;
      const index = preloaded.indexOf(uri);
      if (index >= 0) preloaded.splice(index, 1);
    }),
    clearAllPreloadedSources: vi.fn(async () => { preloaded.length = 0; }),
    getPreloadedSources: vi.fn(async () => [...preloaded]),
  };
});

vi.mock('expo-audio', () => ({
  createAudioPlayer: native.createAudioPlayer,
  setAudioModeAsync: native.setAudioModeAsync,
  preload: native.preload,
  clearPreloadedSource: native.clearPreloadedSource,
  clearAllPreloadedSources: native.clearAllPreloadedSources,
  getPreloadedSources: native.getPreloadedSources,
}));

import { audioCoordinator, createSegmentedAudioAdapter } from '../../mobile/src/audio/AudioCoordinator';
import { SegmentedSpeechPlayer } from '../../mobile/src/audio/SegmentedSpeechPlayer';
import { runSpeechGeneration, speechGenerationCoordinator } from '../../mobile/src/audio/speech-generation';
import { createNewWordsAudioEventBridge } from '../../mobile/src/features/words/new-words-audio-events';
import { createNewWordsAdvanceController } from '../../mobile/src/features/words/useNewWordsAdvance';
import { prepareSpeechRecognitionAudio } from '../../mobile/src/speech/prepare-speech-recognition-audio';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('AudioCoordinator native lifecycle', () => {
  beforeEach(async () => {
    speechGenerationCoordinator.invalidate();
    await audioCoordinator.finishRecognition();
    await audioCoordinator.stop();
    await audioCoordinator.clearPreloads();
    native.events.length = 0;
    native.preloaded.length = 0;
    native.createAudioPlayer.mockClear();
    native.setAudioModeAsync.mockClear();
    native.preload.mockClear();
    native.clearPreloadedSource.mockClear();
    native.clearAllPreloadedSources.mockClear();
    native.getPreloadedSources.mockClear();
  });
  afterEach(() => audioCoordinator.stop());

  it('serializes release before creating the replacement player', async () => {
    await audioCoordinator.play('/one.mp3', 0.85, undefined, 'speech:one');
    await audioCoordinator.play('/two.mp3', 0.85, undefined, 'speech:two');
    expect(native.events).toEqual([
      'create:1', 'play:1', 'remove:1', 'pause:1', 'release:1', 'create:2', 'play:2',
    ]);
  });

  it('keeps native time updates flowing after pausing and resuming a segmented message', async () => {
    const player = new SegmentedSpeechPlayer({ text: 'Keep reading.', languageCode: 'en', ownerId: 'message:resume-clock', request: async () => ({ audioUrl: '/resume.wav', words: [] }), adapter: createSegmentedAudioAdapter() });
    await player.toggle();
    const status = { isLoaded: true, isBuffering: false, playing: true, didJustFinish: false, duration: 2, playbackRate: 0.85 };
    native.emitLatest({ ...status, currentTime: 0.2 });
    player.pause();
    await player.toggle();
    native.emitLatest({ ...status, currentTime: 0.8 });
    expect(player.getSnapshot().currentTime).toBe(0.8);
    expect(native.createAudioPlayer).toHaveBeenCalledOnce();
    await player.dispose();
  });

  it('does not let cosmetic feedback replace an active speech owner', async () => {
    await audioCoordinator.play('/speech.mp3', 0.85, undefined, 'message:1');
    await expect(audioCoordinator.playCosmetic(1)).resolves.toBe(false);
    expect(native.createAudioPlayer).toHaveBeenCalledOnce();
  });

  it('plays cosmetic feedback while the route is idle', async () => {
    await expect(audioCoordinator.playCosmetic(1)).resolves.toBe(true);
    expect(native.events).toHaveLength(2);
    expect(native.events[0]).toMatch(/^create:\d+$/);
    expect(native.events[1]).toBe(native.events[0].replace('create:', 'play:'));
  });

  it('reserves queued speech before a deferred audio mode change lets cosmetic audio race', async () => {
    const mode = deferred<undefined>();
    native.setAudioModeAsync.mockImplementationOnce(() => mode.promise);
    const speech = audioCoordinator.play('/speech.mp3', 0.85, undefined, 'message:queued');
    const cosmetic = audioCoordinator.playCosmetic(1);
    mode.resolve(undefined);

    await expect(speech).resolves.toBe(true);
    await expect(cosmetic).resolves.toBe(false);
  });

  it('reserves segmented speech while captioning is pending', async () => {
    const caption = deferred<{ audioUrl: string; words: [] }>();
    const player = new SegmentedSpeechPlayer({
      text: 'Pending.', languageCode: 'en', ownerId: 'message:caption',
      request: () => caption.promise,
      adapter: createSegmentedAudioAdapter(),
    });
    const playing = player.toggle();

    await expect(audioCoordinator.playCosmetic(1)).resolves.toBe(false);
    caption.resolve({ audioUrl: '/speech.mp3', words: [] });
    await playing;
    await player.dispose();
  });

  it('does not let late speech take the audio route while recognition is active', async () => {
    await audioCoordinator.prepareForRecognition();

    await expect(audioCoordinator.play('/late.mp3', 0.85, undefined, 'message:late')).resolves.toBe(false);
    expect(native.createAudioPlayer).not.toHaveBeenCalled();

    await audioCoordinator.finishRecognition();
  });

  it('invalidates active segmented playback before recognition and remains retryable', async () => {
    const request = vi.fn(async () => ({ audioUrl: '/segmented-active.mp3', words: [] as [] }));
    const player = new SegmentedSpeechPlayer({
      text: 'Active.', languageCode: 'en', ownerId: 'message:active-recognition', request,
      adapter: createSegmentedAudioAdapter(),
    });
    await player.toggle();
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: true, didJustFinish: false,
      currentTime: 0.2, duration: 1, playbackRate: 0.85,
    });
    expect(player.getSnapshot().status).toBe('playing');

    await audioCoordinator.prepareForRecognition();
    const playsBeforeFinish = native.events.filter((event) => event.startsWith('play:')).length;
    expect(player.getSnapshot()).toMatchObject({ status: 'idle', currentTime: 0, duration: 0 });

    await audioCoordinator.finishRecognition();
    expect(native.events.filter((event) => event.startsWith('play:'))).toHaveLength(playsBeforeFinish);
    await player.toggle();
    expect(request).toHaveBeenCalledOnce();
    expect(native.events.filter((event) => event.startsWith('play:'))).toHaveLength(playsBeforeFinish + 1);
    await player.dispose();
  });

  it('propagates SpeechInput recognition preparation as an interruption that releases new-words advance', async () => {
    const timer = { callback: null as (() => void) | null };
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance, {
      set(callback) { timer.callback = callback; return 1 as never; },
      clear() { timer.callback = null; },
    });
    const player = new SegmentedSpeechPlayer({
      text: 'Recognition boundary.', languageCode: 'en', ownerId: 'new-words:recognition-boundary',
      request: async () => ({ audioUrl: '/new-words-recognition.mp3', words: [] }),
      adapter: createSegmentedAudioAdapter(),
    });
    const bridge = createNewWordsAudioEventBridge({
      onAudioStarted: () => controller.audioStarted(false),
      onAudioEnded: () => controller.audioEnded(),
      onAudioInterrupted: () => controller.audioInterrupted(),
    });
    player.subscribe((state) => bridge.observe(state.status));
    controller.begin();
    await player.toggle();
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: true, didJustFinish: false,
      currentTime: 0.2, duration: 1, playbackRate: 0.85,
    });
    controller.schedule();
    timer.callback?.();
    expect(advance).not.toHaveBeenCalled();

    await prepareSpeechRecognitionAudio();

    expect(player.getSnapshot().status).toBe('idle');
    expect(advance).toHaveBeenCalledTimes(1);
    await audioCoordinator.finishRecognition();
    await player.dispose();
  });

  it('counts one replay only after the segmented adapter reports real playing', async () => {
    const replayStarted = vi.fn();
    const player = new SegmentedSpeechPlayer({
      text: 'Replay boundary.', languageCode: 'en', ownerId: 'new-words:replay-boundary',
      request: async () => ({ audioUrl: '/new-words-replay.mp3', words: [] }),
      adapter: createSegmentedAudioAdapter(),
    });
    const bridge = createNewWordsAudioEventBridge({ onReplayStarted: replayStarted });
    player.subscribe((state) => bridge.observe(state.status));
    await player.toggle();
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: true, didJustFinish: false,
      currentTime: 0.2, duration: 1, playbackRate: 0.85,
    });
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: false, didJustFinish: true,
      currentTime: 1, duration: 1, playbackRate: 0.85,
    });

    bridge.requestReplay();
    await player.seek(0);
    expect(replayStarted).not.toHaveBeenCalled();
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: true, didJustFinish: false,
      currentTime: 0, duration: 1, playbackRate: 0.85,
    });
    native.emitLatest({
      isLoaded: true, isBuffering: false, playing: true, didJustFinish: false,
      currentTime: 0.1, duration: 1, playbackRate: 0.85,
    });
    expect(replayStarted).toHaveBeenCalledTimes(1);
    await player.dispose();
  });

  it('cancels pending segmented captioning across recognition and allows a later retry', async () => {
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const request = vi.fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({ audioUrl: '/segmented-retry.mp3', words: [] });
    const player = new SegmentedSpeechPlayer({
      text: 'Pending.', languageCode: 'en', ownerId: 'message:pending-recognition', request,
      adapter: createSegmentedAudioAdapter(),
    });
    const original = player.toggle();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());

    await audioCoordinator.prepareForRecognition();
    await audioCoordinator.finishRecognition();
    await expect(audioCoordinator.playCosmetic(1)).resolves.toBe(true);
    const playsBeforeStaleCaption = native.events.filter((event) => event.startsWith('play:')).length;
    pending.resolve({ audioUrl: '/stale-after-recognition.mp3', words: [] });
    await original;

    expect(player.getSnapshot()).toMatchObject({ status: 'idle', currentTime: 0, duration: 0 });
    expect(native.events.filter((event) => event.startsWith('play:'))).toHaveLength(playsBeforeStaleCaption);
    await audioCoordinator.stop('gamification');
    await player.toggle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(native.createAudioPlayer).toHaveBeenCalledTimes(2);
    await player.dispose();
  });

  it('cancels pending legacy synthesis across recognition without automatic replay', async () => {
    const pending = deferred<string>();
    const ownerId = 'legacy:pending-recognition';
    const releasePriority = audioCoordinator.reserveSpeech(ownerId);
    const original = runSpeechGeneration(
      speechGenerationCoordinator,
      ownerId,
      () => pending.promise,
      (source, signal) => audioCoordinator.play(source, 0.85, undefined, ownerId, signal, 0, undefined, releasePriority),
    ).finally(releasePriority);

    await audioCoordinator.prepareForRecognition();
    await audioCoordinator.finishRecognition();
    pending.resolve('/legacy-stale.mp3');
    await expect(original).resolves.toBe(false);
    expect(native.createAudioPlayer).not.toHaveBeenCalled();

    const retryRelease = audioCoordinator.reserveSpeech(ownerId);
    const retry = runSpeechGeneration(
      speechGenerationCoordinator,
      ownerId,
      async () => '/legacy-retry.mp3',
      (source, signal) => audioCoordinator.play(source, 0.85, undefined, ownerId, signal, 0, undefined, retryRelease),
    ).finally(retryRelease);
    await expect(retry).resolves.toBe(true);
    expect(native.createAudioPlayer).toHaveBeenCalledOnce();
  });

  it('keeps segmented captioning started during recognition refused after recognition ends', async () => {
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const request = vi.fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({ audioUrl: '/segmented-after-recognition-retry.mp3', words: [] });
    const player = new SegmentedSpeechPlayer({
      text: 'Started during recognition.', languageCode: 'en', ownerId: 'message:during-recognition', request,
      adapter: createSegmentedAudioAdapter(),
    });

    await audioCoordinator.prepareForRecognition();
    const original = player.toggle();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await audioCoordinator.finishRecognition();
    pending.resolve({ audioUrl: '/segmented-stale-after-finish.mp3', words: [] });
    await original;

    expect(player.getSnapshot()).toMatchObject({ status: 'paused', currentTime: 0, duration: 0 });
    expect(native.createAudioPlayer).not.toHaveBeenCalled();
    await player.toggle();
    expect(request).toHaveBeenCalledOnce();
    expect(native.createAudioPlayer).toHaveBeenCalledOnce();
    await player.dispose();
  });

  it('keeps legacy synthesis started during recognition refused after recognition ends', async () => {
    const pending = deferred<string>();
    const ownerId = 'legacy:during-recognition';

    await audioCoordinator.prepareForRecognition();
    const speechLease = audioCoordinator.reserveSpeech(ownerId);
    const original = runSpeechGeneration(
      speechGenerationCoordinator,
      ownerId,
      () => pending.promise,
      (source, signal) => audioCoordinator.play(source, 0.85, undefined, ownerId, signal, 0, undefined, speechLease),
    ).finally(speechLease);
    await audioCoordinator.finishRecognition();
    pending.resolve('/legacy-stale-after-finish.mp3');

    await expect(original).resolves.toBe(false);
    expect(native.createAudioPlayer).not.toHaveBeenCalled();

    const retryLease = audioCoordinator.reserveSpeech(ownerId);
    const retry = runSpeechGeneration(
      speechGenerationCoordinator,
      ownerId,
      async () => '/legacy-after-recognition-retry.mp3',
      (source, signal) => audioCoordinator.play(source, 0.85, undefined, ownerId, signal, 0, undefined, retryLease),
    ).finally(retryLease);
    await expect(retry).resolves.toBe(true);
    expect(native.createAudioPlayer).toHaveBeenCalledOnce();
  });

  it('caps retained native preloads and clears replaced or consumed sources', async () => {
    const adapter = createSegmentedAudioAdapter();
    const signal = new AbortController().signal;
    native.preloaded.push('/stale-external.mp3');

    await adapter.preload?.({ audioUrl: '/one.mp3', words: [] }, { signal, ownerId: 'message:one' });
    await adapter.preload?.({ audioUrl: '/two.mp3', words: [] }, { signal, ownerId: 'message:two' });
    expect(native.preloaded).toHaveLength(2);
    expect(native.clearPreloadedSource).toHaveBeenCalledWith('/stale-external.mp3');

    await adapter.preload?.({ audioUrl: '/three.mp3', words: [] }, { signal, ownerId: 'message:three' });

    expect(native.getPreloadedSources).toHaveBeenCalled();
    expect(native.clearPreloadedSource).toHaveBeenCalledWith(expect.objectContaining({ uri: '/one.mp3' }));
    expect(native.preloaded).toEqual(['/two.mp3', '/three.mp3']);
    await adapter.play({ audioUrl: '/three.mp3', words: [] }, {
      ownerId: 'message:three', playbackId: 3, rate: 0.85, startTime: 0, signal,
    });
    expect(native.clearPreloadedSource).toHaveBeenCalledWith(expect.objectContaining({ uri: '/three.mp3' }));
    expect(native.preloaded).toEqual(['/two.mp3']);
  });
});
