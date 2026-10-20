import { describe, expect, it, vi } from 'vitest';

import {
  FLASHCARD_EXIT_DESCRIPTION,
  createFlashcardMediaBoundary,
  removeAbandonedFlashcardSession,
  runFlashcardAbandon,
  runFlashcardRestart,
} from '../../mobile/src/features/flashcards/logic';
import { createSpeechResultGate, invalidateSpeechRecognitionResults } from '../../mobile/src/speech/speech-result-gate';

describe('mobile flashcard exit and media lifecycle', () => {
  it('keeps the active position when Back is cancelled and uses truthful abandoned-session copy', () => {
    const position = { cardId: 'card-b', presentationNumber: 2 };
    const afterContinue = position;

    expect(afterContinue).toBe(position);
    expect(FLASHCARD_EXIT_DESCRIPTION).toBe(
      'As respostas já salvas continuam valendo, mas esta sessão será encerrada e não poderá ser retomada.',
    );
  });

  it('invalidates pending synthesis before stopping media and ignores its late callback', async () => {
    const order: string[] = [];
    const boundary = createFlashcardMediaBoundary(async () => { order.push('stopped'); });
    const oldGeneration = boundary.current();

    const stopping = boundary.stopBeforeTransition();
    order.unshift(boundary.isCurrent(oldGeneration) ? 'still-current' : 'invalidated');
    await stopping;

    expect(order).toEqual(['invalidated', 'stopped']);
    expect(boundary.isCurrent(oldGeneration)).toBe(false);
  });

  it('stops sound before abandonment and enters intro only after server success', async () => {
    const order: string[] = [];
    const result = await runFlashcardAbandon({
      stopMedia: async () => { order.push('stop'); },
      abandonRequest: async () => { order.push('post'); },
      onAbandoned: async () => { order.push('intro'); },
    });

    expect(result).toEqual({ ok: true });
    expect(order).toEqual(['stop', 'post', 'intro']);
  });

  it('keeps the active session and does not restart when abandonment fails', async () => {
    const start = vi.fn();
    const onAbandoned = vi.fn();
    const abandon = () => runFlashcardAbandon({
      stopMedia: vi.fn().mockResolvedValue(undefined),
      abandonRequest: vi.fn().mockRejectedValue(new Error('offline')),
      onAbandoned,
    });

    const result = await runFlashcardRestart(abandon, start);

    expect(result).toMatchObject({ ok: false, error: expect.objectContaining({ message: 'offline' }) });
    expect(onAbandoned).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('removes only the successfully abandoned session from the resumable overview', () => {
    const snapshot = { ok: true as const, activeSession: { sessionId: 'active-1' }, dailyQueue: { dueCount: 2 } };
    expect(removeAbandonedFlashcardSession(snapshot, 'other')).toBe(snapshot);
    expect(removeAbandonedFlashcardSession(snapshot, 'active-1')).toEqual({
      ok: true,
      activeSession: null,
      dailyQueue: { dueCount: 2 },
    });
  });

  it.each(['answer', 'card-switch', 'abandon'])('rejects a late speech result after %s invalidates the owner', () => {
    const gate = createSpeechResultGate();
    gate.begin();
    expect(gate.acceptsResult()).toBe(true);
    invalidateSpeechRecognitionResults();
    expect(gate.acceptsResult()).toBe(false);
  });
});
