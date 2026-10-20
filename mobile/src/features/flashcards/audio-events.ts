type AudioToken = Readonly<{ ownerId: string; generation: number; slow: boolean; id: number }>;
type OwnerAudioState = {
  status: 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'ended' | 'error';
  ownerId?: string;
  error?: string;
};

export function createFlashcardAudioEventBridge(callbacks: {
  onReplayStarted?: (event: { slow: boolean }) => void;
  onAudioFailed?: (error?: string) => void;
}) {
  let sequence = 0;
  let current: { token: AudioToken; counted: boolean; failed: boolean } | null = null;

  return {
    request(input: Omit<AudioToken, 'id'>): AudioToken {
      const token = Object.freeze({ ...input, id: ++sequence });
      current = { token, counted: false, failed: false };
      return token;
    },
    observe(token: AudioToken, state: OwnerAudioState) {
      if (!current || current.token !== token || state.ownerId !== token.ownerId) return;
      if (state.status === 'playing' && !current.counted) {
        current.counted = true;
        callbacks.onReplayStarted?.({ slow: token.slow });
      }
      if (state.status === 'error' && !current.failed) {
        current.failed = true;
        callbacks.onAudioFailed?.(state.error);
      }
    },
    cancel() {
      current = null;
    },
  };
}

export function createFlashcardAudioSubscriptionSlot() {
  let unsubscribe: (() => void) | null = null;
  let requestId = 0;
  return {
    nextRequestId: () => ++requestId,
    replace(next: () => void) {
      unsubscribe?.();
      unsubscribe = next;
    },
    clear(candidate?: () => void) {
      if (candidate && unsubscribe !== candidate) return;
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
