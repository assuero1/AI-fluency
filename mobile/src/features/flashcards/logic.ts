import { speechLocaleFor, isTargetLanguageCode, type NativeLanguageCode } from '@talkito/contracts';
import {
  advanceFlashcardQueue,
  comboAfterAnswer,
  createFlashcardQueue,
  initialComboState,
  rebuildFlashcardQueue,
  selectNextQueueItem,
  type AnswerMatch,
  type ComboState,
  type FlashcardType,
  type QueueItem,
  type RecallRating,
  compareFlashcardAnswer,
} from '@talkito/contracts';

export type { AnswerMatch, QueueItem, RecallRating };
export const createQueue = createFlashcardQueue;
export const advanceQueue = advanceFlashcardQueue;
export const selectNext = selectNextQueueItem;
export const rebuildQueue = rebuildFlashcardQueue;

export const FLASHCARD_ANSWER_MAX_LENGTH = 300;
export const FLASHCARD_EXIT_DESCRIPTION = 'As respostas já salvas continuam valendo, mas esta sessão será encerrada e não poderá ser retomada.';

export function flashcardAnswerLocale(type: FlashcardType, languageCode: string, nativeLanguageCode: NativeLanguageCode = 'pt-BR') {
  if (type === 'target_to_native' || type === 'listening') return speechLocaleFor(nativeLanguageCode);
  return isTargetLanguageCode(languageCode) ? speechLocaleFor(languageCode) : languageCode;
}

export function isFlashcardAutoForgot(input: { forgot: boolean; match: AnswerMatch }) {
  return input.forgot || input.match === 'incorrect' || input.match === 'unknown';
}

export function rebuildFlashcardCombo(attempts: readonly { rating: RecallRating }[]): ComboState {
  return attempts.reduce(
    (combo, attempt) => comboAfterAnswer(combo, attempt.rating !== 'forgot'),
    initialComboState(),
  );
}

export function createFlashcardMediaBoundary(stopMedia: () => void | Promise<void>) {
  let generation = 0;
  return {
    current: () => generation,
    isCurrent: (candidate: number) => candidate === generation,
    stopBeforeTransition() {
      generation += 1;
      return Promise.resolve(stopMedia());
    },
  };
}

type FlashcardAbandonResult = { ok: true } | { ok: false; error: unknown };

export async function runFlashcardAbandon(input: {
  stopMedia: () => void | Promise<void>;
  abandonRequest: () => void | Promise<void>;
  onAbandoned: () => void | Promise<void>;
}): Promise<FlashcardAbandonResult> {
  try {
    await input.stopMedia();
    await input.abandonRequest();
    await input.onAbandoned();
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function runFlashcardRestart(
  abandon: () => FlashcardAbandonResult | Promise<FlashcardAbandonResult>,
  start: () => void | Promise<void>,
) {
  const result = await abandon();
  if (result.ok) await start();
  return result;
}

export function removeAbandonedFlashcardSession<
  T extends { activeSession: { sessionId: string } | null },
>(snapshot: T, sessionId: string): T {
  if (snapshot.activeSession?.sessionId !== sessionId) return snapshot;
  return { ...snapshot, activeSession: null };
}

export function compareCardAnswer(input: string, expected: string, accepted: string[]): AnswerMatch {
  return compareFlashcardAnswer(input, expected, accepted);
}
