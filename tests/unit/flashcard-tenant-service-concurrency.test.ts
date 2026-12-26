import { beforeEach, describe, expect, it, vi } from 'vitest';

const owner = { id: 'user-owner', fields: {} };
const attacker = { id: 'user-attacker', fields: {} };
const ownerProfile = { id: 'profile-owner', fields: { language_code: 'es', language_name: 'Espanhol' } };
const attackerProfile = { id: 'profile-attacker', fields: { language_code: 'es', language_name: 'Espanhol' } };
const card = { id: 'card-a', sessionId: 'session-shared', type: 'native_to_target', targetWordId: 'word-a', supportingWordIds: [], prompt: 'olá', expectedAnswer: 'hola', acceptedAnswers: [], translation: 'olá', difficulty: 1 };
const cardRecord = { id: card.id, fields: { user_id: owner.id, practice_session_id: 'session-shared', target_word_id: card.targetWordId, supporting_word_ids: '[]', card_type: card.type, prompt: card.prompt, expected_answer: card.expectedAnswer, accepted_answers: '[]', translation: card.translation, difficulty: 1, initial_position: 0, generation_source: 'deterministic', created_at: new Date().toISOString() } };
const session = { id: 'session-shared', fields: { user_id: owner.id, language_profile_id: ownerProfile.id, type: 'flashcards', status: 'active', started_at: new Date().toISOString(), focus: JSON.stringify({ wordIds: ['word-a'], cards: [card] }) } };
const word = { id: 'word-a', fields: { user_id: owner.id, language_profile_id: ownerProfile.id, review_state: 'learning' } };

const getSessionUser = vi.fn();
const getActiveLanguageProfile = vi.fn(async (user: { id: string }) => user.id === owner.id ? ownerProfile : attackerProfile);
const listRecordsWhereAll = vi.fn();
const listRecordsWhere = vi.fn();
const createRecord = vi.fn();
const updateRecord = vi.fn();
const createEvent = vi.fn();
const completeFlashcardPracticeDurably = vi.fn();
const claimFlashcardSessionOperation = vi.fn();
const releaseFlashcardSessionOperation = vi.fn(async () => true);
const recordFlashcardAttemptDurably = vi.fn();

vi.mock('../../lib/ai/client', () => ({ createChatCompletion: vi.fn() }));
vi.mock('../../lib/learning/profile', () => ({ getSessionUser, getActiveLanguageProfile, getDailyNewCardsQuota: vi.fn(() => 10) }));
vi.mock('../../lib/learning/achievements', () => ({ previewAchievements: vi.fn(async () => []) }));
vi.mock('../../lib/learning/quests', () => ({
  collectQuestInputs: vi.fn(async () => ({ userId: owner.id, dayStamp: '2026-09-12', conversationsToday: 0, flashcardsToday: 0, bestFlashcardScoreToday: 0, newWordsToday: 0, minutesToday: 0, queueSessionCardCount: 0 })),
  buildDailyQuests: vi.fn(() => [])
}));
vi.mock('../../lib/supabase/client', () => ({
  getTeableClient: () => ({ listRecordsWhereAll, listRecordsWhere, createRecord, updateRecord, createEvent, completeFlashcardPracticeDurably, claimFlashcardSessionOperation, releaseFlashcardSessionOperation, recordFlashcardAttemptDurably })
}));

describe('authenticated flashcard service concurrency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getActiveLanguageProfile.mockImplementation(async (user: { id: string }) => user.id === owner.id ? ownerProfile : attackerProfile);
    listRecordsWhereAll.mockImplementation(async (table: string, filters: Array<{ field: string; value: string }>) => {
      const userId = filters.find((filter) => filter.field === 'user_id')?.value;
      if (userId !== owner.id) return [];
      if (table === 'practiceSessions') return [session];
      if (table === 'words') return [word];
      return [];
    });
    listRecordsWhere.mockImplementation(async (table: string, field: string, value: string) => {
      const valid = (field === 'user_id' && value === owner.id) || (field === 'practice_session_id' && value === session.id);
      if (!valid) return [];
      if (table === 'flashcards') return [cardRecord];
      if (table === 'flashcardAttempts') return [];
      return [];
    });
    updateRecord.mockResolvedValue(session);
    createEvent.mockResolvedValue({ id: 'event-a', fields: {} });
    releaseFlashcardSessionOperation.mockResolvedValue(true);
    recordFlashcardAttemptDurably.mockResolvedValue({ status: 'recorded', attempt: { id: 'attempt-owner', fields: {
      practice_session_id: session.id, flashcard_id: card.id, word_id: word.id, presentation_number: 1,
      client_attempt_id: 'same-attempt-id', user_answer: 'hola', normalized_answer: 'hola', match_result: 'exact',
      suggested_rating: 'easy', final_rating: 'good', was_correct: true, response_time_ms: 1000,
      used_speech: false, audio_replay_count: 0, created_at: new Date().toISOString(),
    } } });
  });

  it('does not share an in-flight completion with another authenticated user using the same public IDs', async () => {
    let releaseOwner!: () => void;
    getSessionUser
      .mockResolvedValueOnce(owner)
      .mockResolvedValueOnce(attacker)
      .mockResolvedValueOnce(owner)
      .mockResolvedValueOnce(attacker);
    completeFlashcardPracticeDurably.mockImplementation(async (input: { profileId: string }) => {
      if (input.profileId === attackerProfile.id) return { status: 'not_found' };
      await new Promise<void>((resolve) => { releaseOwner = resolve; });
      return { status: 'effects_completed', result: { score: 100 } };
    });
    const { completeFlashcardPractice } = await import('../../lib/learning/flashcards');
    const answer = [{ cardId: card.id, presentationNumber: 1, userAnswer: 'hola', rating: 'good', forgot: false, usedSpeech: false, responseTimeMs: 1000 }];

    const ownerCall = completeFlashcardPractice(session.id, 'same-completion-id', answer);
    const attackerCall = completeFlashcardPractice(session.id, 'same-completion-id', answer);
    const outcomes = Promise.allSettled([ownerCall, attackerCall]);
    await vi.waitFor(() => expect(completeFlashcardPracticeDurably).toHaveBeenCalledTimes(1));
    releaseOwner();

    const [ownerResult, attackerResult] = await outcomes;
    expect(ownerResult).toMatchObject({ status: 'fulfilled', value: { score: 100 } });
    expect(attackerResult).toMatchObject({ status: 'rejected', reason: { status: 404 } });
  });

  it('does not share an in-flight attempt with another authenticated user using the same public IDs', async () => {
    let releaseOwner!: () => void;
    getSessionUser
      .mockResolvedValueOnce(owner)
      .mockResolvedValueOnce(attacker)
      .mockResolvedValueOnce(owner);
    claimFlashcardSessionOperation.mockImplementation(async (input: { profileId: string }) => {
      if (input.profileId === attackerProfile.id) return { status: 'not_found' };
      await new Promise<void>((resolve) => { releaseOwner = resolve; });
      return { status: 'claimed' };
    });
    createRecord.mockImplementation(async (_table: string, fields: Record<string, unknown>) => ({ id: 'attempt-owner', fields }));
    const { persistFlashcardAttempt } = await import('../../lib/learning/flashcards');
    const input = { sessionId: session.id, clientAttemptId: 'same-attempt-id', cardId: card.id, presentationNumber: 1, userAnswer: 'hola', rating: 'good', forgot: false, usedSpeech: false, responseTimeMs: 1000 };

    const ownerCall = persistFlashcardAttempt(input);
    const attackerCall = persistFlashcardAttempt(input);
    const outcomes = Promise.allSettled([ownerCall, attackerCall]);
    await vi.waitFor(() => expect(claimFlashcardSessionOperation).toHaveBeenCalledTimes(1));
    releaseOwner();

    const [ownerResult, attackerResult] = await outcomes;
    expect(ownerResult).toMatchObject({ status: 'fulfilled', value: { id: 'attempt-owner' } });
    expect(attackerResult).toMatchObject({ status: 'rejected', reason: { status: 404 } });
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
