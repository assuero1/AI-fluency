import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_AUDIO_RATE } from '@talkito/contracts';
import {
  SegmentedSpeechPlayer,
  type SegmentedAudioAdapter,
  type SegmentedAdapterState,
} from '../../mobile/src/audio/SegmentedSpeechPlayer';
import { createSpeechClient } from '../../mobile/src/api/speech-client';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function createAdapter() {
  let listener: ((state: SegmentedAdapterState) => void) | undefined;
  const adapter: SegmentedAudioAdapter = {
    preload: vi.fn(async () => undefined),
    play: vi.fn(async () => true),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(async () => undefined),
    seekTo: vi.fn(async () => undefined),
    setRate: vi.fn(),
    subscribeForOwner: vi.fn((_ownerId, next) => { listener = next; return () => { listener = undefined; }; }),
  };
  return {
    adapter,
    emit: (state: SegmentedAdapterState) => {
      const playback = vi.mocked(adapter.play).mock.calls.at(-1)?.[1];
      listener?.({
        ...state,
        ownerId: state.ownerId ?? playback?.ownerId,
        playbackId: state.playbackId ?? playback?.playbackId,
      });
    },
  };
}

describe('SegmentedSpeechPlayer', () => {
  it('recreates playback when resuming a cancelled native setup instead of resuming an absent source', async () => {
    const setup = deferred<boolean>();
    const { adapter } = createAdapter();
    vi.mocked(adapter.play).mockImplementationOnce(() => setup.promise);
    const player = new SegmentedSpeechPlayer({ text: 'Ready.', languageCode: 'en', ownerId: 'setup-race', request: async () => ({ audioUrl: '/ready.wav', words: [] }), adapter });
    const pending = player.toggle();
    await vi.waitFor(() => expect(adapter.play).toHaveBeenCalledOnce());
    player.pause();
    setup.resolve(false);
    await pending;
    await player.toggle();
    expect(adapter.play).toHaveBeenCalledTimes(2);
    expect(adapter.resume).not.toHaveBeenCalled();
    await player.dispose();
  });

  it('does not replay automatic audio when its message is remounted', async () => {
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({ text: 'Welcome.', languageCode: 'en', ownerId: 'auto-once', request: async () => ({ audioUrl: '/welcome.wav', words: [] }), adapter });
    await player.playAutomaticallyOnce();
    player.pause();
    await player.playAutomaticallyOnce();
    expect(adapter.play).toHaveBeenCalledOnce();
    expect(adapter.resume).not.toHaveBeenCalled();
    await player.dispose();
  });

  it('plays the whole bubble after transient native paused events without manual advance', async () => {
    const { adapter, emit } = createAdapter();
    const player = new SegmentedSpeechPlayer({ text: 'One. Two. Three.', languageCode: 'en', ownerId: 'whole-bubble', request: async (text) => ({ audioUrl: `/${text}.wav`, words: [] }), adapter });
    await player.toggle();
    for (let index = 0; index < 3; index++) {
      emit({ status: 'paused', currentTime: 0, duration: 1, rate: DEFAULT_AUDIO_RATE });
      emit({ status: 'playing', currentTime: 0.1, duration: 1, rate: DEFAULT_AUDIO_RATE });
      expect(player.getSnapshot().status).toBe('playing');
      emit({ status: 'paused', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE });
      emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE });
      if (index < 2) await vi.waitFor(() => expect(adapter.play).toHaveBeenCalledTimes(index + 2));
    }
    expect(player.getSnapshot().status).toBe('ended');
    expect(vi.mocked(adapter.play).mock.calls.map((call) => call[1].sentenceIndex)).toEqual([0, 1, 2]);
    await player.dispose();
  });

  it('follows native track changes without restarting the player or losing timestamps', async () => {
    const { adapter, emit } = createAdapter();
    adapter.enqueue = vi.fn(async () => true);
    const request = vi.fn(async (text: string) => ({ audioUrl: `/${text}.wav`, words: [{ word: text, start_time: 0, end_time: 1 }] }));
    const player = new SegmentedSpeechPlayer({ text: 'One. Two. Three.', languageCode: 'en', ownerId: 'queue:1', request, adapter });
    await player.toggle();
    await vi.waitFor(() => expect(adapter.enqueue).toHaveBeenCalledTimes(2));
    emit({ status: 'playing', sentenceIndex: 1, currentTime: 0.12, duration: 1, rate: DEFAULT_AUDIO_RATE });
    expect(player.getSnapshot()).toMatchObject({ sentenceIndex: 1, currentTime: 0.12, words: [{ word: 'Two.', start_time: 0, end_time: 1 }] });
    expect(adapter.play).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(adapter.enqueue).toHaveBeenCalledTimes(3));
    player.pause();
    emit({ status: 'playing', sentenceIndex: 2, currentTime: 0, duration: 1, rate: DEFAULT_AUDIO_RATE });
    expect(player.getSnapshot().sentenceIndex).toBe(1);
    await player.dispose();
  });

  it('plays the first sentence while the second request is still pending and prefetches two ahead', async () => {
    const first = deferred<{ audioUrl: string; words: [] }>();
    const second = deferred<{ audioUrl: string; words: [] }>();
    const third = deferred<{ audioUrl: string; words: [] }>();
    const request = vi.fn((text: string) => text === 'One.' ? first.promise : text === 'Two.' ? second.promise : third.promise);
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({ text: 'One. Two. Three.', languageCode: 'en', ownerId: 'message:1', request, adapter });

    const playing = player.toggle();
    first.resolve({ audioUrl: '/one.mp3', words: [] });
    await vi.waitFor(() => expect(adapter.play).toHaveBeenCalledOnce());

    expect(request).toHaveBeenCalledWith('One.', expect.any(AbortSignal));
    expect(request).toHaveBeenCalledWith('Two.', expect.any(AbortSignal));
    expect(request).toHaveBeenCalledWith('Three.', expect.any(AbortSignal));
    expect(second.promise).toBeInstanceOf(Promise);
    await player.dispose();
    await playing;
  });

  it('does not play when paused before synthesis resolves', async () => {
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({ text: 'Late.', languageCode: 'en', ownerId: 'message:pause', request: () => pending.promise, adapter });

    const playing = player.toggle();
    player.pause();
    pending.resolve({ audioUrl: '/late.mp3', words: [] });
    await playing;

    expect(adapter.play).not.toHaveBeenCalled();
    expect(player.getSnapshot().status).toBe('paused');
  });

  it('ignores late ended and playing callbacks after pause', async () => {
    const { adapter, emit } = createAdapter();
    const request = vi.fn(async (text: string) => ({ audioUrl: `/${text}.mp3`, words: [] as [] }));
    const player = new SegmentedSpeechPlayer({ text: 'One. Two.', languageCode: 'en', ownerId: 'message:late', request, adapter });
    await player.toggle();

    player.pause();
    const requestsAfterPause = request.mock.calls.length;
    emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:late' });
    emit({ status: 'playing', currentTime: 0.2, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:late' });

    expect(player.getSnapshot().status).toBe('paused');
    expect(request).toHaveBeenCalledTimes(requestsAfterPause);
  });

  it('retries immediately after pausing speculative work that has not settled yet', async () => {
    const first = deferred<{ audioUrl: string; words: [] }>();
    const second = deferred<{ audioUrl: string; words: [] }>();
    const request = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({
      text: 'Retry.', languageCode: 'en', ownerId: 'message:retry', request, adapter,
    });

    const original = player.toggle();
    player.pause();
    const retry = player.toggle();
    second.resolve({ audioUrl: '/retry.mp3', words: [] });
    first.resolve({ audioUrl: '/stale.mp3', words: [] });
    await Promise.all([original, retry]);

    expect(request).toHaveBeenCalledTimes(2);
    expect(adapter.play).toHaveBeenCalledOnce();
    expect(adapter.play).toHaveBeenCalledWith(
      expect.objectContaining({ audioUrl: '/retry.mp3' }),
      expect.anything(),
    );
  });

  it('does not play when disposed before synthesis resolves', async () => {
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({ text: 'Late.', languageCode: 'en', ownerId: 'message:dispose', request: () => pending.promise, adapter });

    const playing = player.toggle();
    const disposing = player.dispose();
    pending.resolve({ audioUrl: '/late.mp3', words: [] });
    await Promise.all([playing, disposing]);

    expect(adapter.play).not.toHaveBeenCalled();
    expect(adapter.stop).toHaveBeenCalledOnce();
  });

  it('invalidates a previous sentence callback after seek', async () => {
    const first = deferred<{ audioUrl: string; words: [] }>();
    const second = deferred<{ audioUrl: string; words: [] }>();
    const { adapter } = createAdapter();
    const player = new SegmentedSpeechPlayer({
      text: 'First. Second.', languageCode: 'en', ownerId: 'message:seek', adapter,
      request: (text) => text === 'First.' ? first.promise : second.promise,
    });

    const original = player.toggle();
    const sought = player.seek(1, 0.4);
    first.resolve({ audioUrl: '/first.mp3', words: [] });
    second.resolve({ audioUrl: '/second.mp3', words: [] });
    await Promise.all([original, sought]);

    expect(adapter.play).toHaveBeenCalledOnce();
    expect(adapter.play).toHaveBeenCalledWith(
      expect.objectContaining({ audioUrl: '/second.mp3' }),
      expect.objectContaining({ startTime: 0.4 }),
    );
    expect(adapter.pause).toHaveBeenCalledWith('message:seek');
  });

  it('ignores the old source ending while a cross-sentence seek is loading', async () => {
    const third = deferred<{ audioUrl: string; words: [] }>();
    const { adapter, emit } = createAdapter();
    const player = new SegmentedSpeechPlayer({
      text: 'First. Second. Third.', languageCode: 'en', ownerId: 'message:cross-seek', adapter,
      request: (text) => {
        if (text === 'Third.') {
          return third.promise;
        }
        return Promise.resolve({ audioUrl: `/${text}.mp3`, words: [] });
      },
    });
    await player.toggle();
    const oldPlaybackId = vi.mocked(adapter.play).mock.calls[0]?.[1].playbackId;
    const seeking = player.seek(2, 0.25);
    expect(adapter.pause).toHaveBeenCalledWith('message:cross-seek');

    emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:cross-seek', playbackId: oldPlaybackId });
    expect(player.getSnapshot().sentenceIndex).toBe(2);
    expect(player.getSnapshot().status).toBe('loading');
    third.resolve({ audioUrl: '/third.mp3', words: [] });
    await seeking;
    expect(adapter.play).toHaveBeenCalledTimes(2);

    emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:cross-seek', playbackId: oldPlaybackId });
    expect(player.getSnapshot().status).toBe('loading');
  });

  it('advances once for duplicate native ended events', async () => {
    const { adapter, emit } = createAdapter();
    const request = vi.fn(async (text: string) => ({ audioUrl: `/${text}.mp3`, words: [] as [] }));
    const player = new SegmentedSpeechPlayer({ text: 'One. Two.', languageCode: 'en', ownerId: 'message:end', request, adapter });
    await player.toggle();
    emit({ status: 'playing', currentTime: 0.1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:end' });
    emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:end' });
    emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:end' });
    await vi.waitFor(() => expect(adapter.play).toHaveBeenCalledTimes(2));
    expect(player.getSnapshot().sentenceIndex).toBe(1);
  });

  it('pauses the previous speech owner as soon as another player claims playback', async () => {
    const firstAdapter = createAdapter();
    const secondAdapter = createAdapter();
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const firstPlayer = new SegmentedSpeechPlayer({
      text: 'First.', languageCode: 'en', ownerId: 'message:first', adapter: firstAdapter.adapter,
      request: async () => ({ audioUrl: '/first.mp3', words: [] }),
    });
    const secondPlayer = new SegmentedSpeechPlayer({
      text: 'Second.', languageCode: 'en', ownerId: 'message:second', adapter: secondAdapter.adapter,
      request: () => pending.promise,
    });

    await firstPlayer.toggle();
    const secondPlayback = secondPlayer.toggle();

    expect(firstAdapter.adapter.pause).toHaveBeenCalledWith('message:first');
    expect(firstPlayer.getSnapshot().status).toBe('paused');
    firstAdapter.emit({ status: 'playing', currentTime: 0.5, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:first' });
    firstAdapter.emit({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: 'message:first' });
    expect(firstPlayer.getSnapshot().status).toBe('paused');
    pending.resolve({ audioUrl: '/second.mp3', words: [] });
    await secondPlayback;
    await Promise.all([firstPlayer.dispose(), secondPlayer.dispose()]);
  });

  it('keeps a segment retryable when the audio route refuses playback', async () => {
    const { adapter } = createAdapter();
    vi.mocked(adapter.play).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const request = vi.fn(async () => ({ audioUrl: '/route.mp3', words: [] as [] }));
    const player = new SegmentedSpeechPlayer({
      text: 'Route.', languageCode: 'en', ownerId: 'message:route', request, adapter,
    });

    await player.toggle();
    expect(player.getSnapshot().status).toBe('paused');
    await player.toggle();

    expect(request).toHaveBeenCalledOnce();
    expect(adapter.play).toHaveBeenCalledTimes(2);
  });

  it('preloads without starting playback', async () => {
    const { adapter } = createAdapter();
    const request = vi.fn(async () => ({ audioUrl: '/ready.mp3', words: [] as [] }));
    const player = new SegmentedSpeechPlayer({ text: 'Ready.', languageCode: 'en', ownerId: 'message:preload', request, adapter });
    await player.preload();
    expect(request).toHaveBeenCalledOnce();
    expect(adapter.preload).toHaveBeenCalledOnce();
    expect(adapter.play).not.toHaveBeenCalled();
    expect(player.getSnapshot().status).toBe('idle');
  });

  it('still plays after a speculative preload is revoked while the player remains mounted', async () => {
    const { adapter } = createAdapter();
    const request = vi.fn(async () => ({ audioUrl: '/mounted.mp3', words: [] as [] }));
    const player = new SegmentedSpeechPlayer({ text: 'Mounted.', languageCode: 'en', ownerId: 'message:mounted', request, adapter });
    player.mount();
    await player.preload();
    await player.cancelPreload();
    await player.toggle();

    expect(adapter.play).toHaveBeenCalledOnce();
    await player.dispose();
  });

  it('cancels a pending speculative preload on rerender without disposing the mounted player', async () => {
    const pending = deferred<{ audioUrl: string; words: [] }>();
    const { adapter } = createAdapter();
    const request = vi.fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({ audioUrl: '/mounted-after-rerender.mp3', words: [] });
    const player = new SegmentedSpeechPlayer({
      text: 'Mounted.', languageCode: 'en', ownerId: 'message:rerender', request, adapter,
    });
    player.mount();

    const preloading = player.preload();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await player.cancelPreload();
    pending.resolve({ audioUrl: '/stale-preload.mp3', words: [] });
    await preloading;
    expect(adapter.preload).not.toHaveBeenCalled();

    await player.toggle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(adapter.play).toHaveBeenCalledWith(
      expect.objectContaining({ audioUrl: '/mounted-after-rerender.mp3' }),
      expect.anything(),
    );
    await player.dispose();
  });
});

describe('captioned speech client', () => {
  it('falls back to direct synthesis for only the failed sentence and keeps real timestamps when present', async () => {
    const transport = vi.fn(async (path: string, body: unknown) => {
      const text = (body as { text: string }).text;
      if (path === '/api/voice/captioned' && text === 'Fallback.') throw new Error('captioning unavailable');
      if (path === '/api/voice/synthesize') return { ok: true, audioUrl: '/fallback.mp3', languageCode: 'en' };
      return { ok: true, audioUrl: '/captioned.mp3', languageCode: 'en', words: [{ word: 'Timed', start_time: 0, end_time: 0.4 }] };
    });
    const client = createSpeechClient({ transport, baseUrl: 'https://talkito.test/' });

    await expect(client.request({ text: 'Fallback.', languageCode: 'en', scope: { userId: 'u', profileId: 'p' } })).resolves.toEqual({ audioUrl: 'https://talkito.test/fallback.mp3', words: [] });
    await expect(client.request({ text: 'Timed.', languageCode: 'en', scope: { userId: 'u', profileId: 'p' } })).resolves.toEqual({ audioUrl: 'https://talkito.test/captioned.mp3', words: [{ word: 'Timed', start_time: 0, end_time: 0.4 }] });
    expect(transport.mock.calls.map(([path]) => path)).toEqual(['/api/voice/captioned', '/api/voice/synthesize', '/api/voice/captioned']);
  });

  it('does not turn an intentional cancellation into a fallback request', async () => {
    const controller = new AbortController();
    const transport = vi.fn(async () => { controller.abort(); throw new Error('cancelled'); });
    const client = createSpeechClient({ transport, baseUrl: 'https://talkito.test/' });
    await expect(client.request({ text: 'Cancelled.', languageCode: 'en', scope: { userId: 'u', profileId: 'p' }, signal: controller.signal })).rejects.toThrow(/cancel/i);
    expect(transport).toHaveBeenCalledOnce();
  });

  it('keeps shared same-text work alive when the first waiter aborts during owner handoff', async () => {
    const response = deferred<unknown>();
    const transport = vi.fn((_path: string, _body: unknown, signal?: AbortSignal) => new Promise<unknown>((resolve, reject) => {
      const abort = () => reject(new Error('shared transport aborted'));
      signal?.addEventListener('abort', abort, { once: true });
      void response.promise.then(resolve, reject);
    }));
    const client = createSpeechClient({ transport, baseUrl: 'https://talkito.test/' });
    const firstController = new AbortController();
    const secondController = new AbortController();
    const first = client.request({ text: 'Same.', languageCode: 'en', scope: { userId: 'u', profileId: 'p' }, signal: firstController.signal });
    const second = client.request({ text: 'Same.', languageCode: 'en', scope: { userId: 'u', profileId: 'p' }, signal: secondController.signal });

    firstController.abort();
    response.resolve({ ok: true, audioUrl: '/same.mp3', words: [] });

    await expect(first).rejects.toThrow(/cancel/i);
    await expect(second).resolves.toEqual({ audioUrl: 'https://talkito.test/same.mp3', words: [] });
    expect(transport).toHaveBeenCalledOnce();
  });

  it('retries same-text work when a replacement player claims ownership after the old waiter is cancelled', async () => {
    const transport = vi.fn()
      .mockImplementationOnce((_path: string, _body: unknown, signal?: AbortSignal) => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('old shared task cancelled')), { once: true });
      }))
      .mockResolvedValueOnce({ ok: true, audioUrl: '/replacement.mp3', words: [] });
    const client = createSpeechClient({ transport, baseUrl: 'https://talkito.test/' });
    const firstAdapter = createAdapter();
    const secondAdapter = createAdapter();
    const request = (text: string, signal: AbortSignal) => client.request({
      text, languageCode: 'en', scope: { userId: 'u', profileId: 'p' }, signal,
    });
    const firstPlayer = new SegmentedSpeechPlayer({
      text: 'Same.', languageCode: 'en', ownerId: 'message:old', request, adapter: firstAdapter.adapter,
    });
    const secondPlayer = new SegmentedSpeechPlayer({
      text: 'Same.', languageCode: 'en', ownerId: 'message:new', request, adapter: secondAdapter.adapter,
    });

    const oldPlayback = firstPlayer.toggle();
    await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
    const replacementPlayback = secondPlayer.toggle();
    await Promise.all([oldPlayback, replacementPlayback]);

    expect(transport).toHaveBeenCalledTimes(2);
    expect(firstPlayer.getSnapshot().status).toBe('paused');
    expect(secondPlayer.getSnapshot().status).not.toBe('error');
    expect(secondAdapter.adapter.play).toHaveBeenCalledOnce();
    await Promise.all([firstPlayer.dispose(), secondPlayer.dispose()]);
  });
});
