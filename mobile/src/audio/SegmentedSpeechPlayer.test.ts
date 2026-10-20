import { describe, expect, it, vi } from 'vitest';
import type { CaptionedSpeech, WordTimestamp } from '@talkito/contracts';

import { SegmentedSpeechPlayer, type SegmentedAudioAdapter, type SegmentedAdapterState } from './SegmentedSpeechPlayer';

const WORDS: Record<string, WordTimestamp[]> = {
  'Hello world.': [
    { word: 'Hello', start_time: 0, end_time: 0.8 },
    { word: 'world', start_time: 0.8, end_time: 1.6 },
  ],
  'How are you?': [
    { word: 'How', start_time: 0, end_time: 0.5 },
    { word: 'are', start_time: 0.5, end_time: 0.9 },
    { word: 'you', start_time: 0.9, end_time: 1.4 },
  ],
};
const OWNER = 'message-audio:m1';

function createFakeAdapter() {
  const owners = new Map<string, (state: SegmentedAdapterState) => void>();
  const adapter: SegmentedAudioAdapter = {
    play: vi.fn(async () => true),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(async () => undefined),
    seekTo: vi.fn(async () => undefined),
    setRate: vi.fn(),
    subscribeForOwner: (ownerId, listener) => {
      owners.set(ownerId, listener);
      listener({ status: 'idle', currentTime: 0, duration: 0, rate: 1 });
      return () => { owners.delete(ownerId); };
    },
  };
  return {
    adapter,
    emitFor: (state: SegmentedAdapterState) => { owners.get(state.ownerId ?? OWNER)?.(state); },
  };
}

function createPlayer(adapter: SegmentedAudioAdapter) {
  const request = vi.fn(async (text: string): Promise<CaptionedSpeech> => ({
    audioUrl: `https://voice/${encodeURIComponent(text)}.mp3`,
    words: WORDS[text] ?? [],
  }));
  const player = new SegmentedSpeechPlayer({
    text: 'Hello world. How are you?',
    languageCode: 'en-US',
    ownerId: OWNER,
    adapter,
    request,
  });
  player.mount();
  return { player, request };
}

describe('SegmentedSpeechPlayer word-timing continuity', () => {
  it('mantém as palavras da frase alvo ao buscar dentro da mesma frase', async () => {
    const { adapter, emitFor } = createFakeAdapter();
    const { player } = createPlayer(adapter);
    const frames: { status: string; sentenceIndex: number; words: WordTimestamp[]; duration: number }[] = [];
    player.subscribe((state) => frames.push({ status: state.status, sentenceIndex: state.sentenceIndex, words: state.words, duration: state.duration }));
    await player.toggle();
    emitFor({ status: 'playing', currentTime: 0.4, duration: 1.6, rate: 1, ownerId: OWNER, playbackId: 1 });
    expect(player.getSnapshot().words).toEqual(WORDS['Hello world.']);

    await player.seek(0, 0.8);
    const snapshot = player.getSnapshot();
    expect(snapshot.words).toEqual(WORDS['Hello world.']);
    expect(snapshot.currentTime).toBeGreaterThanOrEqual(0.8);
    const pausedFrames = frames.filter((frame) => frame.status === 'paused');
    expect(pausedFrames.length).toBeGreaterThan(0);
    for (const frame of pausedFrames) {
      expect(frame.words).toEqual(WORDS['Hello world.']);
      expect(frame.duration).toBe(1.6);
    }
    await player.dispose();
  });

  it('zera a duração ao buscar outra frase e usa as palavras da frase alvo', async () => {
    const { adapter, emitFor } = createFakeAdapter();
    const { player } = createPlayer(adapter);
    const frames: { status: string; sentenceIndex: number; words: WordTimestamp[]; duration: number }[] = [];
    player.subscribe((state) => frames.push({ status: state.status, sentenceIndex: state.sentenceIndex, words: state.words, duration: state.duration }));
    await player.toggle();
    emitFor({ status: 'playing', currentTime: 0.4, duration: 1.6, rate: 1, ownerId: OWNER, playbackId: 1 });

    await player.seek(1, 0);
    const pausedFrame = frames.filter((frame) => frame.status === 'paused').at(-1);
    expect(pausedFrame?.sentenceIndex).toBe(1);
    expect(pausedFrame?.duration).toBe(0);
    expect(pausedFrame?.words).toEqual(WORDS['How are you?']);
    await player.dispose();
  });

  it('troca as palavras atomicamente com o índice quando a fila avança de frase', async () => {
    const { adapter, emitFor } = createFakeAdapter();
    const { player } = createPlayer(adapter);
    await player.toggle();
    emitFor({ status: 'playing', currentTime: 0.4, duration: 1.6, rate: 1, ownerId: OWNER, playbackId: 1 });
    emitFor({ status: 'playing', currentTime: 0.05, duration: 1.4, rate: 1, ownerId: OWNER, playbackId: 1, sentenceIndex: 1 });
    const snapshot = player.getSnapshot();
    expect(snapshot.sentenceIndex).toBe(1);
    expect(snapshot.words).toEqual(WORDS['How are you?']);
    await player.dispose();
  });

  it('não zera as palavras conhecidas durante a janela de loading do replay', async () => {
    const { adapter, emitFor } = createFakeAdapter();
    const { player } = createPlayer(adapter);
    const frames: { status: string; sentenceIndex: number; words: WordTimestamp[] }[] = [];
    player.subscribe((state) => frames.push({ status: state.status, sentenceIndex: state.sentenceIndex, words: state.words }));
    await player.toggle();
    emitFor({ status: 'playing', currentTime: 0.4, duration: 1.6, rate: 1, ownerId: OWNER, playbackId: 1 });
    emitFor({ status: 'ended', currentTime: 1.6, duration: 1.6, rate: 1, ownerId: OWNER, playbackId: 1 });
    await vi.waitFor(() => expect(player.getSnapshot().sentenceIndex).toBe(1));
    emitFor({ status: 'playing', currentTime: 0.05, duration: 1.4, rate: 1, ownerId: OWNER, playbackId: 2 });
    const loadingFrames = frames.filter((frame) => frame.status === 'loading' && frame.sentenceIndex === 1);
    expect(loadingFrames.length).toBeGreaterThan(0);
    for (const frame of loadingFrames) expect(frame.words).toEqual(WORDS['How are you?']);
    await player.dispose();
  });
});

describe('SegmentedSpeechPlayer continuous clock', () => {
  it('projeta o relógio entre eventos nativos enquanto toca', async () => {
    vi.useFakeTimers();
    try {
      const { adapter, emitFor } = createFakeAdapter();
      const { player } = createPlayer(adapter);
      await player.toggle();
      emitFor({ status: 'playing', currentTime: 0.2, duration: 5, rate: 1, ownerId: OWNER, playbackId: 1 });
      const observed: number[] = [];
      player.subscribe((state) => observed.push(state.currentTime));
      vi.advanceTimersByTime(100);
      expect(observed.some((time) => Math.abs(time - 0.3) < 0.02)).toBe(true);
      await player.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prefere o tempo síncrono do adapter quando disponível', async () => {
    vi.useFakeTimers();
    try {
      const { adapter, emitFor } = createFakeAdapter();
      adapter.currentTime = () => 1.23;
      const { player } = createPlayer(adapter);
      await player.toggle();
      emitFor({ status: 'playing', currentTime: 0.2, duration: 5, rate: 1, ownerId: OWNER, playbackId: 1 });
      vi.advanceTimersByTime(100);
      expect(player.getSnapshot().currentTime).toBeCloseTo(1.23, 2);
      await player.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('para de projetar quando a reprodução pausa', async () => {
    vi.useFakeTimers();
    try {
      const { adapter, emitFor } = createFakeAdapter();
      const { player } = createPlayer(adapter);
      await player.toggle();
      emitFor({ status: 'playing', currentTime: 0.2, duration: 5, rate: 1, ownerId: OWNER, playbackId: 1 });
      player.pause();
      const before = player.getSnapshot().currentTime;
      vi.advanceTimersByTime(500);
      expect(player.getSnapshot().currentTime).toBe(before);
      await player.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SegmentedSpeechPlayer prefetch', () => {
  it('dispara o download de todas as frases restantes assim que a primeira começa', async () => {
    const { adapter } = createFakeAdapter();
    const request = vi.fn(async (text: string): Promise<CaptionedSpeech> => ({
      audioUrl: `https://voice/${encodeURIComponent(text)}.mp3`,
      words: WORDS[text] ?? [],
    }));
    const player = new SegmentedSpeechPlayer({
      text: 'Hello world. How are you? See you later.',
      languageCode: 'en-US',
      ownerId: OWNER,
      adapter,
      request,
    });
    player.mount();
    await player.toggle();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    // A ordem não é garantida: as frases restantes disparam em paralelo com a atual.
    expect(request.mock.calls.map((call) => call[0]).sort()).toEqual([
      'Hello world.',
      'How are you?',
      'See you later.',
    ].sort());
    await player.dispose();
  });
});
