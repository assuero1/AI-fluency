import { describe, expect, it, vi } from 'vitest';

import { createFlashcardAudioEventBridge } from '../../mobile/src/features/flashcards/audio-events';

describe('flashcard owner audio events', () => {
  it('counts slow replay once only after the actual owner reaches playing', () => {
    const replay = vi.fn();
    const bridge = createFlashcardAudioEventBridge({ onReplayStarted: replay });
    const token = bridge.request({ ownerId: 'card:a:1', generation: 2, slow: true });
    bridge.observe(token, { status: 'loading', ownerId: 'card:a:1' });
    bridge.observe(token, { status: 'playing', ownerId: 'card:a:1' });
    bridge.observe(token, { status: 'playing', ownerId: 'card:a:1' });
    expect(replay).toHaveBeenCalledTimes(1);
    expect(replay).toHaveBeenCalledWith({ slow: true });
  });

  it.each(['idle', 'paused'] as const)('does not count refused/interrupted playback ending in %s', (status) => {
    const replay = vi.fn();
    const bridge = createFlashcardAudioEventBridge({ onReplayStarted: replay });
    const token = bridge.request({ ownerId: 'card:a:1', generation: 2, slow: false });
    bridge.observe(token, { status: 'loading', ownerId: 'card:a:1' });
    bridge.observe(token, { status, ownerId: status === 'idle' ? undefined : 'card:a:1' });
    expect(replay).not.toHaveBeenCalled();
  });

  it('reports late owner error and ignores stale owner/card generation', () => {
    const failed = vi.fn();
    const bridge = createFlashcardAudioEventBridge({ onAudioFailed: failed });
    const old = bridge.request({ ownerId: 'card:a:1', generation: 1, slow: false });
    const current = bridge.request({ ownerId: 'card:b:1', generation: 2, slow: false });
    bridge.observe(old, { status: 'error', ownerId: 'card:a:1', error: 'old' });
    bridge.observe(current, { status: 'playing', ownerId: 'card:b:1' });
    bridge.observe(current, { status: 'error', ownerId: 'card:b:1', error: 'decoder' });
    bridge.observe(current, { status: 'error', ownerId: 'card:b:1', error: 'decoder' });
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith('decoder');
  });

  it('ignores a refused owner after the card-switch boundary cancels its generation', () => {
    const replay = vi.fn();
    const failed = vi.fn();
    const bridge = createFlashcardAudioEventBridge({ onReplayStarted: replay, onAudioFailed: failed });
    const old = bridge.request({ ownerId: 'card:a:1', generation: 7, slow: false });
    bridge.cancel();
    bridge.observe(old, { status: 'playing', ownerId: 'card:a:1' });
    bridge.observe(old, { status: 'error', ownerId: 'card:a:1', error: 'interrupted' });
    expect(replay).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });
});
