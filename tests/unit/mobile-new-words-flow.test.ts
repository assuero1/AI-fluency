import { describe, expect, it } from 'vitest';
import {
  buildNewWordsAttemptPayload,
  buildNewWordsResultActions,
  buildPracticeDisclosure,
  classifyNewWordRarity,
  decideNewWordsSessionView,
  NEW_WORDS_ANSWER_MAX_LENGTH,
  NEW_WORDS_RESULT_MESSAGE,
  revealProgress,
  splitSentenceAroundTarget,
} from '../../mobile/src/features/words/contract';
import { createIdempotencySlot } from '../../mobile/src/api/idempotency';
import { judgeWithLostResponseReconciliation } from '../../mobile/src/features/words/new-words-transport';

describe('mobile new words flow', () => {
  it('builds handoffs using unique adopted word ids', () => {
    expect(buildNewWordsResultActions(['w1', 'w2', 'w1'])).toEqual({
      flashcards: { wordIds: ['w1', 'w2'] },
      conversation: { huntWordIds: ['w1', 'w2'] },
    });
  });

  it('asks before resuming an existing ready session', () => {
    expect(decideNewWordsSessionView({ preparing: false, sessionId: 'session-1', nextSentenceId: 'sentence-1' }, null)).toBe('resume');
    expect(decideNewWordsSessionView({ preparing: false, sessionId: 'session-1', nextSentenceId: 'sentence-1' }, 'session-1')).toBe('practice');
  });

  it('allows completing a resumed session with no pending sentence', () => {
    expect(decideNewWordsSessionView({ preparing: false, sessionId: 'session-1', nextSentenceId: '' }, null)).toBe('resume-complete');
    expect(decideNewWordsSessionView({ preparing: false, sessionId: 'session-1', nextSentenceId: '' }, 'session-1')).toBe('complete');
  });

  it('keeps attempt and completion ids stable until the timed-out operation succeeds', () => {
    let sequence = 0;
    const slot = createIdempotencySlot(() => `id-${++sequence}`);

    expect(slot.get('attempt:session-1:sentence-1')).toBe('id-1');
    expect(slot.get('attempt:session-1:sentence-1')).toBe('id-1');
    slot.clear('attempt:session-1:sentence-1');
    expect(slot.get('completion:session-1')).toBe('id-2');
    expect(slot.get('completion:session-1')).toBe('id-2');
  });

  it('keeps practice locked until every existing word id has been revealed', () => {
    const words = [
      { wordId: 'w1', senseId: 's1', lemma: 'water', translation: 'água', partOfSpeech: 'noun' },
      { wordId: 'w2', senseId: 's2', lemma: 'figure out', translation: 'descobrir', partOfSpeech: 'phrasal_verb' },
      { wordId: 'w3', senseId: 's3', lemma: 'resilience', translation: 'resiliência', partOfSpeech: 'noun' },
    ];

    expect(revealProgress(words, new Set(['w1', 'w2']))).toEqual({ revealed: 2, total: 3, allRevealed: false });
    expect(revealProgress(words, new Set(['w1', 'w2', 'w3']))).toEqual({ revealed: 3, total: 3, allRevealed: true });
    expect(words.map(({ wordId, senseId }) => ({ wordId, senseId }))).toEqual([
      { wordId: 'w1', senseId: 's1' },
      { wordId: 'w2', senseId: 's2' },
      { wordId: 'w3', senseId: 's3' },
    ]);
  });

  it('matches the frozen web rarity rules', () => {
    expect(classifyNewWordRarity({ lemma: 'water', partOfSpeech: 'noun' }).rarity).toBe('essential');
    expect(classifyNewWordRarity({ lemma: 'figure out', partOfSpeech: 'verb' }).rarity).toBe('native_expression');
    expect(classifyNewWordRarity({ lemma: 'resilience', partOfSpeech: 'noun' }).rarity).toBe('power_word');
  });

  it('highlights the target and discloses judgment details only after judging', () => {
    const target = splitSentenceAroundTarget('I can figure out the answer.', 'figure out');
    expect(target).toEqual({ before: 'I can ', match: 'figure out', after: ' the answer.' });
    expect(buildPracticeDisclosure({
      sentence: 'I can figure out the answer.',
      word: { wordId: 'w2', senseId: 's2', lemma: 'figure out', translation: 'descobrir', partOfSpeech: 'phrasal_verb' },
      answer: 'Eu consigo descobrir a resposta.',
      judgment: null,
    })).toEqual({ target, targetHint: 'figure out · descobrir', reveal: null });
    expect(buildPracticeDisclosure({
      sentence: 'I can figure out the answer.',
      word: { wordId: 'w2', senseId: 's2', lemma: 'figure out', translation: 'descobrir', partOfSpeech: 'phrasal_verb' },
      answer: 'Eu consigo descobrir a resposta.',
      judgment: { verdict: 'correct', feedback: 'Isso mesmo!', correctedTranslation: 'Eu consigo descobrir a resposta.' },
    }).reveal).toEqual({
      answer: 'Eu consigo descobrir a resposta.',
      correctedTranslation: 'Eu consigo descobrir a resposta.',
      verdict: 'correct',
      newSenseTranslation: undefined,
    });
  });

  it('sends measured response, replay, dictation and audio-failure values to judge', () => {
    expect(buildNewWordsAttemptPayload({
      sessionId: 'session-1',
      sentenceId: 'sentence-1',
      clientAttemptId: 'attempt-0001',
      userTranslation: '  A resposta  ',
      startedAt: 1_000,
      now: 3_450,
      usedSpeech: true,
      audioReplayCount: 2,
      audioFailed: true,
    })).toEqual({
      sessionId: 'session-1',
      sentenceId: 'sentence-1',
      clientAttemptId: 'attempt-0001',
      userTranslation: 'A resposta',
      responseTimeMs: 2_450,
      usedSpeech: true,
      audioReplayCount: 2,
      audioFailed: true,
    });
  });

  it('retries a lost response with the same attempt id and one persisted attempt', async () => {
    let requests = 0;
    const persisted = new Set<string>();
    const payload = { sessionId: 'session-1', sentenceId: 'sentence-1', clientAttemptId: 'attempt-0001' };
    const postJudge = async (body: typeof payload) => {
      requests += 1;
      persisted.add(body.clientAttemptId);
      if (requests === 1) throw Object.assign(new Error('timeout after persistence'), { retryable: true });
      return { attemptId: body.clientAttemptId };
    };

    await expect(judgeWithLostResponseReconciliation({
      payload,
      postJudge,
      refetchActiveSession: async () => ({ preparing: false as const, failed: false as const, answeredSentenceIds: ['sentence-1'] }),
      isRetryable: (error) => Boolean((error as { retryable?: boolean }).retryable),
    })).resolves.toEqual({ attemptId: 'attempt-0001' });
    expect(requests).toBe(2);
    expect([...persisted]).toEqual(['attempt-0001']);
  });

  it('uses the frozen web result copy and enforces the 300-character answer boundary', () => {
    expect(NEW_WORDS_RESULT_MESSAGE).toBe('Energia máxima (100%)! Suas novas palavras estão vivas no seu vocabulário.');
    expect(NEW_WORDS_ANSWER_MAX_LENGTH).toBe(300);
    const payload = buildNewWordsAttemptPayload({
      sessionId: 'session-1', sentenceId: 'sentence-1', clientAttemptId: 'attempt-long',
      userTranslation: 'x'.repeat(350), startedAt: 0, now: 1, usedSpeech: false,
      audioReplayCount: 0, audioFailed: false,
    });
    expect(payload.userTranslation).toHaveLength(300);
  });
});
