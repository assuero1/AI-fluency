import { describe, expect, it, vi } from 'vitest';

import {
  buildFlashcardDisclosure,
  createFlashcardMutationController,
  freezeFlashcardAttempt,
  shouldRecoverFlashcardSession,
} from './session-controller';

const cards = [
  { id: 'target', type: 'target_to_native' as const, prompt: 'house', expectedAnswer: 'casa', sentence: 'This house is blue', audioText: 'house' },
  { id: 'native', type: 'native_to_target' as const, prompt: 'casa', expectedAnswer: 'house', sentence: 'This house is blue', audioText: 'house' },
  { id: 'cloze', type: 'cloze' as const, prompt: 'This ___ is blue', expectedAnswer: 'house', sentence: 'This house is blue', audioText: 'This house is blue' },
  { id: 'listen', type: 'listening' as const, prompt: 'This house is blue', expectedAnswer: 'This house is blue', sentence: 'This house is blue', audioText: 'This house is blue' },
];

describe('flashcard presentation controller', () => {
  it.each(cards)('does not disclose the answer before reveal for $type', (card) => {
    const hidden = buildFlashcardDisclosure(card, false, false);
    expect(JSON.stringify(hidden)).not.toContain(card.expectedAnswer);
    if (card.type === 'target_to_native') expect(hidden.sentence).toBe(card.sentence);
    else expect(JSON.stringify(hidden)).not.toContain(card.sentence);

    const revealed = buildFlashcardDisclosure(card, true, false);
    expect(revealed.expectedAnswer).toBe(card.expectedAnswer);
    expect(revealed.sentence).toBe(card.sentence);
  });

  it('reveals listening text only as the true audio fallback', () => {
    expect(buildFlashcardDisclosure(cards[3], false, false).fallbackText).toBeUndefined();
    expect(buildFlashcardDisclosure(cards[3], false, true).fallbackText).toBe('This house is blue');
    expect(buildFlashcardDisclosure({ ...cards[3], audioText: undefined }, false, true).fallbackText).toBe('This house is blue');
  });

  it('freezes every answer metric at reveal', () => {
    const source = { userAnswer: 'house', usedSpeech: false, responseTimeMs: 1200, audioReplayCount: 1, usedSlowAudio: true, audioFailed: false };
    const snapshot = freezeFlashcardAttempt(source);
    Object.assign(source, { userAnswer: 'late transcript', usedSpeech: true, audioReplayCount: 9, audioFailed: true });
    expect(snapshot).toEqual({ userAnswer: 'house', usedSpeech: false, responseTimeMs: 1200, audioReplayCount: 1, usedSlowAudio: true, audioFailed: false });
  });

  it('locks an immediate double rating through attempt and completion', async () => {
    const controller = createFlashcardMutationController();
    const postAttempt = vi.fn(async () => ({ rating: 'good' as const }));
    const postComplete = vi.fn(async () => ({ score: 100 }));
    let unblock!: () => void;
    postAttempt.mockImplementationOnce(() => new Promise((resolve) => { unblock = () => resolve({ rating: 'good' }); }));

    const grade = () => controller.runExclusive('grade', async () => {
      await postAttempt();
      await controller.runCompletion(postComplete);
    });
    const first = grade();
    const second = grade();
    unblock();
    await Promise.all([first, second]);

    expect(postAttempt).toHaveBeenCalledTimes(1);
    expect(postComplete).toHaveBeenCalledTimes(1);
  });

  it.each(['start', 'retrain', 'undo', 'abandon'])('locks immediate double %s before the first await', async (kind) => {
    const controller = createFlashcardMutationController();
    let release!: () => void;
    const operation = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const first = controller.runExclusive(kind, operation);
    const second = controller.runExclusive(kind, operation);
    release();
    expect(await second).toEqual({ started: false });
    await first;
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('recovers a pending completion on direct route entry without autoResume', () => {
    expect(shouldRecoverFlashcardSession({ currentItem: null, attempts: [{ cardId: 'target' }], effectsState: 'effects_pending' })).toBe(true);
    expect(shouldRecoverFlashcardSession({ currentItem: { cardId: 'target' }, attempts: [] })).toBe(false);
  });

  it('freezes undo while an attempt is uncertain and reconciles the same id before reentry', async () => {
    const pending = { key: 's:c:1', clientAttemptId: 'attempt-stable', payload: { userAnswer: 'house' } };
    const controller = createFlashcardMutationController<typeof pending.payload>();
    controller.rememberPendingAttempt(pending);
    const send = vi.fn(async (attempt: typeof pending) => ({ clientAttemptId: attempt.clientAttemptId, rating: 'good' as const }));

    expect(controller.canUndo()).toBe(false);
    expect(await controller.runExclusive('undo', async () => 'undone')).toEqual({ started: false });
    const reconciled = await controller.reconcilePendingAttempt(send);
    expect(send).toHaveBeenCalledWith(pending);
    expect(reconciled).toMatchObject({ started: true, value: { clientAttemptId: 'attempt-stable' } });
    expect(controller.canUndo()).toBe(true);
  });
});
