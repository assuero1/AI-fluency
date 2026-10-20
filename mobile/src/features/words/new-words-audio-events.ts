import type { SpeechPlaybackStatus } from '../../audio/SegmentedSpeechPlayer';

type Callbacks = {
  onAudioStarted?: () => void;
  onAudioEnded?: () => void;
  onAudioInterrupted?: () => void;
  onAudioFailed?: () => void;
  onReplayRequested?: () => void;
  onReplayStarted?: () => void;
};

function isActive(status: SpeechPlaybackStatus) {
  return status === 'loading' || status === 'playing' || status === 'buffering';
}

export function createNewWordsAudioEventBridge(callbacks: Callbacks) {
  let previous: SpeechPlaybackStatus = 'idle';
  let replayPending = false;
  let replayPipelineStarted = false;

  return {
    requestReplay() {
      replayPending = true;
      replayPipelineStarted = false;
      callbacks.onReplayRequested?.();
    },
    observe(status: SpeechPlaybackStatus) {
      const wasActive = isActive(previous);
      const active = isActive(status);
      if (active && !wasActive) callbacks.onAudioStarted?.();

      if (replayPending && (status === 'loading' || status === 'buffering')) replayPipelineStarted = true;
      if (replayPending && status === 'playing') {
        replayPending = false;
        replayPipelineStarted = false;
        callbacks.onReplayStarted?.();
      }

      if (status === 'error' && previous !== 'error') {
        replayPending = false;
        replayPipelineStarted = false;
        callbacks.onAudioFailed?.();
      } else if (status === 'ended' && previous !== 'ended') {
        replayPending = false;
        replayPipelineStarted = false;
        callbacks.onAudioEnded?.();
      } else if (wasActive && !active && (status === 'idle' || status === 'paused')) {
        const replayReset = replayPending && status === 'paused' && !replayPipelineStarted;
        if (!replayReset) callbacks.onAudioInterrupted?.();
        if (!replayReset) {
          replayPending = false;
          replayPipelineStarted = false;
        }
      }
      previous = status;
    },
  };
}
