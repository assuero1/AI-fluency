import { describe, expect, it } from 'vitest';

import { audioProgress, audioStatusFromNative, clampAudioPosition, normalizePlaybackRate } from '../../mobile/src/audio/audio-state';
import { createSpeechGenerationCoordinator, runSpeechGeneration } from '../../mobile/src/audio/speech-generation';

describe('mobile audio state', () => {
  it('maps native loading, playing, paused and ended transitions', () => {
    expect(audioStatusFromNative({ isLoaded: false, isBuffering: false, playing: false, didJustFinish: false })).toBe('loading');
    expect(audioStatusFromNative({ isLoaded: true, isBuffering: false, playing: true, didJustFinish: false })).toBe('playing');
    expect(audioStatusFromNative({ isLoaded: true, isBuffering: false, playing: false, didJustFinish: false })).toBe('paused');
    expect(audioStatusFromNative({ isLoaded: true, isBuffering: false, playing: false, didJustFinish: true })).toBe('ended');
  });

  it('clamps seeking and progress to the loaded duration', () => {
    expect(clampAudioPosition(-2, 30)).toBe(0);
    expect(clampAudioPosition(40, 30)).toBe(30);
    expect(audioProgress(15, 30)).toBe(0.5);
    expect(audioProgress(5, 0)).toBe(0);
  });

  it('only accepts the supported player rates', () => {
    expect(normalizePlaybackRate(0.75)).toBe(0.75);
    expect(normalizePlaybackRate(0.85)).toBe(0.85);
    expect(normalizePlaybackRate(1)).toBe(1);
    expect(normalizePlaybackRate(1.25)).toBe(0.85);
  });

  it('aborts an in-flight synthesis and prevents stale playback after session cleanup', async () => {
    const coordinator = createSpeechGenerationCoordinator();
    let finishSynthesis!: (value: string) => void;
    let receivedSignal: AbortSignal | undefined;
    let played: string | null = null;
    const synthesis = new Promise<string>((resolve) => { finishSynthesis = resolve; });
    const pending = runSpeechGeneration(
      coordinator,
      'message:A',
      (signal) => { receivedSignal = signal; return synthesis; },
      async (audioUrl) => { played = audioUrl; },
    );

    coordinator.invalidate();
    finishSynthesis('private-A-audio');

    await expect(pending).resolves.toBe(false);
    expect(receivedSignal?.aborted).toBe(true);
    expect(played).toBeNull();
  });

  it('propagates a refused audio route instead of reporting generation success', async () => {
    const coordinator = createSpeechGenerationCoordinator();
    await expect(runSpeechGeneration(
      coordinator,
      'message:refused',
      async () => '/audio.mp3',
      async () => false,
    )).resolves.toBe(false);
  });
});
