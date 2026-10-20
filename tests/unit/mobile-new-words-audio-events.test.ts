import { describe, expect, it, vi } from 'vitest';

import { createNewWordsAudioEventBridge } from '../../mobile/src/features/words/new-words-audio-events';

describe('new words audio event bridge', () => {
  it('counts a replay only when its generation reaches playing', () => {
    const replayStarted = vi.fn();
    const interrupted = vi.fn();
    const bridge = createNewWordsAudioEventBridge({ onReplayStarted: replayStarted, onAudioInterrupted: interrupted });

    bridge.observe('ended');
    bridge.requestReplay();
    bridge.observe('loading');
    expect(replayStarted).not.toHaveBeenCalled();
    bridge.observe('playing');
    bridge.observe('playing');
    expect(replayStarted).toHaveBeenCalledTimes(1);
  });

  it.each(['paused', 'idle', 'error'] as const)('does not count a replay refused or canceled as %s', (terminal) => {
    const replayStarted = vi.fn();
    const interrupted = vi.fn();
    const bridge = createNewWordsAudioEventBridge({ onReplayStarted: replayStarted, onAudioInterrupted: interrupted });

    bridge.observe('ended');
    bridge.requestReplay();
    bridge.observe('loading');
    bridge.observe(terminal);
    expect(replayStarted).not.toHaveBeenCalled();
  });

  it('reports stop as interruption rather than a natural end', () => {
    const ended = vi.fn();
    const interrupted = vi.fn();
    const bridge = createNewWordsAudioEventBridge({ onAudioEnded: ended, onAudioInterrupted: interrupted });
    bridge.observe('loading');
    bridge.observe('playing');
    bridge.observe('idle');
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(ended).not.toHaveBeenCalled();
  });
});
