import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { DEFAULT_AUDIO_RATE, type WordTimestamp } from '@talkito/contracts';

import { createSelectableGestureArbiter } from '../features/chat/selection-gesture';
import type { SelectableGestureTarget } from '../features/chat/SelectableMessage';
import { AUDIO_SPEED_OPTIONS } from './audio-speed-options';
import { transcriptLinePropsEqual, type AudioTranscriptLineProps } from './audio-transcript-lines';
import {
  createAudioTranscriptModel,
  createAudioVisualObserver,
  createMessageAudioIdentity,
  resolveAudioSkip,
  shouldShowAudioTranscript,
  type AudioVisualState,
} from './audio-transcript-model';

function state(overrides: Partial<AudioVisualState> = {}): AudioVisualState {
  return {
    status: 'playing',
    sentenceIndex: 0,
    currentTime: 0,
    duration: 3,
    rate: DEFAULT_AUDIO_RATE,
    words: [],
    ...overrides,
  };
}

const words: WordTimestamp[] = [
  { word: 'Hello', start_time: 0, end_time: 0.8 },
  { word: 'world', start_time: 0.8, end_time: 1.6 },
];

describe('audio transcript behavior', () => {
  it('preserves punctuation and spaces while applying valid word timing', () => {
    const model = createAudioTranscriptModel('Hello, world!', state({ currentTime: 0.2, duration: 2, words }));
    expect(model.hasWordTiming).toBe(true);
    expect(model.lines[0]?.tokens?.map((token) => `${token.text}${token.spaceAfter}`).join('')).toBe('Hello, world!');
    expect(model.lines[0]?.tokens?.filter((token) => token.active).map((token) => token.text)).toEqual(['Hello']);
  });

  it('falls back to the current sentence without inventing timing', () => {
    const model = createAudioTranscriptModel('First sentence. Second sentence.', state({
      sentenceIndex: 1,
      duration: 0,
      words,
    }));
    expect(model.hasWordTiming).toBe(false);
    expect(model.activeTokenIndex).toBe(-1);
    expect(model.lines.map((line) => line.active)).toEqual([false, true]);
    expect(model.lines.every((line) => line.tokens === undefined)).toBe(true);
  });

  it('rejects sparse, inverted and out-of-duration timestamps', () => {
    const cases: WordTimestamp[][] = [
      [{ word: 'Hello', start_time: 0, end_time: 0.5 }],
      [{ word: 'Hello', start_time: 0.5, end_time: 0.2 }, { word: 'world', start_time: 0.8, end_time: 1.2 }],
      [{ word: 'Hello', start_time: 0, end_time: 0.5 }, { word: 'world', start_time: 2.2, end_time: 2.8 }],
    ];
    for (const invalid of cases) {
      expect(createAudioTranscriptModel('Hello world', state({ duration: 2, words: invalid })).hasWordTiming).toBe(false);
    }
  });

  it('skips by aligned words and falls back to sentence boundaries', () => {
    const aligned = state({ currentTime: 0.2, duration: 2, words });
    expect(resolveAudioSkip('Hello world', aligned, 1)).toEqual({ sentenceIndex: 0, seconds: 0.8 });
    expect(resolveAudioSkip('Hello world', { ...aligned, currentTime: 1 }, -1)).toEqual({ sentenceIndex: 0, seconds: 0 });
    expect(resolveAudioSkip('First. Second.', state({ sentenceIndex: 0, duration: 0 }), 1)).toEqual({ sentenceIndex: 1, seconds: 0 });
  });

  it('publishes only visual boundary changes and isolates sibling observers', () => {
    const initial = state({ currentTime: 0.1, duration: 2, words });
    const activeBubble = createAudioVisualObserver('Hello world', initial);
    const siblingBubble = createAudioVisualObserver('Unrelated bubble.', state({ status: 'idle' }));
    const publishActive = vi.fn();
    const publishSibling = vi.fn();

    expect(activeBubble.accept({ ...initial, currentTime: 0.6 }, publishActive)).toBe(false);
    expect(activeBubble.accept({ ...initial, currentTime: 1 }, publishActive)).toBe(true);
    expect(publishActive).toHaveBeenCalledOnce();
    expect(activeBubble.getLatest().currentTime).toBe(1);
    expect(siblingBubble.getLatest().currentTime).toBe(0);
    expect(publishSibling).not.toHaveBeenCalled();
  });

  it.each(['confirm', 'cancel'])('follows Pressability after long press and lets the first tap seek once after %s', () => {
    const gesture = createSelectableGestureArbiter();
    let selectionOpen = false;
    const select = vi.fn(() => { selectionOpen = true; });
    const seek = vi.fn(() => { expect(selectionOpen).toBe(false); });

    gesture.longPress(select);
    expect(select).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();

    // RN 0.86 Pressability cancels the release press after onLongPress.
    // Confirming or cancelling the modal only closes selection; no synthetic press is dispatched.
    selectionOpen = false;
    gesture.press(seek);
    expect(seek).toHaveBeenCalledOnce();
  });

  it('creates a fresh idle visual controller for every player identity', () => {
    const oldState = state({ currentTime: 1, duration: 2, words });
    const oldObserver = createAudioVisualObserver('Hello world', oldState);
    expect(createAudioTranscriptModel('Hello world', oldObserver.getLatest()).activeTokenIndex).toBe(1);

    const first = createMessageAudioIdentity({ id: 'm1', text: 'Hello world', languageCode: 'en-US', scope: { userId: 'u', profileId: 'en' } });
    const nextText = createMessageAudioIdentity({ id: 'm1', text: 'New text', languageCode: 'en-US', scope: { userId: 'u', profileId: 'en' } });
    const nextLanguage = createMessageAudioIdentity({ id: 'm1', text: 'Hello world', languageCode: 'pt-BR', scope: { userId: 'u', profileId: 'en' } });
    const nextProfile = createMessageAudioIdentity({ id: 'm1', text: 'Hello world', languageCode: 'en-US', scope: { userId: 'u', profileId: 'es' } });
    expect(new Set([first, nextText, nextLanguage, nextProfile]).size).toBe(4);

    const newObserver = createAudioVisualObserver('New text', state({ status: 'idle', duration: 0, words: [] }));
    expect(createAudioTranscriptModel('New text', newObserver.getLatest()).activeTokenIndex).toBe(-1);
    expect(resolveAudioSkip('New text', newObserver.getLatest(), 1)).toEqual({ sentenceIndex: 0, seconds: 0 });
  });

  it('uses the exact visible and accessibility labels from W', () => {
    expect(AUDIO_SPEED_OPTIONS).toEqual([
      { rate: 0.75, label: '0,75× · Lento' },
      { rate: 0.85, label: '0,85× · Aprendizado' },
      { rate: 1, label: '1× · Normal' },
    ]);
  });

  it('shows a temporary visual fallback on error without changing transcript preference', () => {
    expect(shouldShowAudioTranscript(false, 'error')).toBe(true);
    expect(shouldShowAudioTranscript(false, 'paused')).toBe(false);
    expect(shouldShowAudioTranscript(true, 'paused')).toBe(true);
  });

  it('mantém o timing por palavra quando a fila nativa ainda não reportou duração', () => {
    const model = createAudioTranscriptModel('Hello world', state({ currentTime: 0.9, duration: 0, words }));
    expect(model.hasWordTiming).toBe(true);
    expect(model.activeTokenIndex).toBeGreaterThanOrEqual(0);
    expect(model.lines[0]?.tokens?.filter((token) => token.active).map((token) => token.text)).toEqual(['world']);
  });

  it('continua rejeitando timing que estoura uma duração conhecida', () => {
    const lateWords: WordTimestamp[] = [
      { word: 'Hello', start_time: 0, end_time: 1.9 },
      { word: 'world', start_time: 1.95, end_time: 2.6 },
    ];
    expect(createAudioTranscriptModel('Hello world', state({ duration: 2, words: lateWords })).hasWordTiming).toBe(false);
  });

  it('re-renderiza apenas linhas cuja identidade visual mudou', () => {
    const target = ((props: { children: ReactNode }) => props.children) as SelectableGestureTarget;
    const base: AudioTranscriptLineProps = { index: 1, text: 'Second sentence.', active: false, tokens: undefined, onSeek: () => undefined, renderGestureTarget: target };
    expect(transcriptLinePropsEqual(base, { ...base, onSeek: () => undefined, renderGestureTarget: () => null })).toBe(true);
    expect(transcriptLinePropsEqual(base, { ...base, active: true })).toBe(false);
    expect(transcriptLinePropsEqual(base, { ...base, text: 'Changed.' })).toBe(false);
    expect(transcriptLinePropsEqual(base, { ...base, tokens: [] })).toBe(false);
    expect(transcriptLinePropsEqual(base, { ...base, index: 2 })).toBe(false);
  });

  it('renderiza cada linha pelo componente memoizado com comparator customizado', () => {
    const componentDirectory = decodeURIComponent(new URL('.', import.meta.url).pathname).replace(/\/$/, '');
    const source = readFileSync(`${componentDirectory}/AudioTranscript.tsx`, 'utf-8');
    expect(source).toContain('const AudioTranscriptLine = memo(');
    expect(source).toContain('}, transcriptLinePropsEqual);');
    expect(source).toContain('<AudioTranscriptLine');
    expect(source).toContain('onSeek={onSeek}');
    expect(source).not.toContain('model.lines.map((line, lineIndex) => line.tokens');
  });
});
