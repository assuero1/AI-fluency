import type { FlashcardType } from '@talkito/contracts';

export type FlashcardDisclosureCard = {
  type: FlashcardType;
  prompt: string;
  expectedAnswer: string;
  sentence?: string;
  audioText?: string;
};

export type FrozenFlashcardAttempt = Readonly<{
  userAnswer: string;
  usedSpeech: boolean;
  responseTimeMs: number;
  audioReplayCount: number;
  usedSlowAudio: boolean;
  audioFailed: boolean;
}>;

export type PendingFlashcardAttempt<TPayload = unknown> = {
  key: string;
  clientAttemptId: string;
  payload: TPayload;
};

export function shouldRecoverFlashcardSession(session: {
  currentItem: unknown | null;
  attempts: readonly unknown[];
  effectsState?: string;
}) {
  return !session.currentItem && session.attempts.length > 0 && session.effectsState === 'effects_pending';
}

export function buildFlashcardDisclosure(card: FlashcardDisclosureCard, revealed: boolean, audioFailed: boolean) {
  if (revealed) {
    return {
      prompt: card.type === 'listening' ? undefined : card.prompt,
      expectedAnswer: card.expectedAnswer,
      sentence: card.sentence,
    };
  }
  if (card.type === 'listening') {
    return { fallbackText: audioFailed ? card.audioText ?? card.expectedAnswer : undefined };
  }
  return { prompt: card.prompt, sentence: card.type === 'target_to_native' ? card.sentence : undefined };
}

export function freezeFlashcardAttempt(input: FrozenFlashcardAttempt): FrozenFlashcardAttempt {
  return Object.freeze({
    userAnswer: input.userAnswer.trim().slice(0, 300),
    usedSpeech: input.usedSpeech,
    responseTimeMs: Math.max(0, Math.round(input.responseTimeMs)),
    audioReplayCount: Math.max(0, Math.round(input.audioReplayCount)),
    usedSlowAudio: input.usedSlowAudio,
    audioFailed: input.audioFailed,
  });
}

type ExclusiveResult<T> = { started: false } | { started: true; value: T };

export function createFlashcardMutationController<TPayload = unknown>() {
  let activeMutation: string | null = null;
  let completionActive = false;
  let pendingAttempt: PendingFlashcardAttempt<TPayload> | null = null;

  async function reconcile<T>(send: (attempt: PendingFlashcardAttempt<TPayload>) => T | Promise<T>): Promise<T | null> {
    const attempt = pendingAttempt;
    if (!attempt) return null;
    const value = await send(attempt);
    if (pendingAttempt === attempt) pendingAttempt = null;
    return value;
  }

  async function runExclusive<T>(kind: string, operation: () => T | Promise<T>): Promise<ExclusiveResult<T>> {
    if (activeMutation || (kind === 'undo' && pendingAttempt)) return { started: false };
    activeMutation = kind;
    try {
      return { started: true, value: await operation() };
    } finally {
      activeMutation = null;
    }
  }

  async function runCompletion<T>(operation: () => T | Promise<T>): Promise<ExclusiveResult<T>> {
    if (completionActive) return { started: false };
    completionActive = true;
    try {
      return { started: true, value: await operation() };
    } finally {
      completionActive = false;
    }
  }

  return {
    runExclusive,
    runCompletion,
    rememberPendingAttempt(attempt: PendingFlashcardAttempt<TPayload>) {
      pendingAttempt = attempt;
    },
    pendingAttempt: () => pendingAttempt,
    clearPendingAttempt(key?: string) {
      if (!key || pendingAttempt?.key === key) pendingAttempt = null;
    },
    canUndo: () => !activeMutation && !pendingAttempt,
    async reconcilePendingAttempt<T>(send: (attempt: PendingFlashcardAttempt<TPayload>) => T | Promise<T>): Promise<ExclusiveResult<T | null>> {
      if (!pendingAttempt) return { started: true, value: null };
      return runExclusive('reconcile', () => reconcile(send));
    },
    reconcilePendingAttemptWithinLock: reconcile,
  };
}
