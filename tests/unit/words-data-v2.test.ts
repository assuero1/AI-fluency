import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getWordsPageV2: vi.fn(),
  listRecordsWhereAll: vi.fn(),
  getSessionUser: vi.fn(),
  getActiveLanguageProfile: vi.fn(),
  getPendingWordLocalizations: vi.fn(),
  listRecordsWhereIn: vi.fn(),
  project: vi.fn(),
}));

vi.mock('@/lib/supabase/client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/supabase/client')>();
  return { ...original, getTeableClient: () => ({ getWordsPageV2: mocks.getWordsPageV2, listRecordsWhereAll: mocks.listRecordsWhereAll, getPendingWordLocalizations: mocks.getPendingWordLocalizations, listRecordsWhereIn: mocks.listRecordsWhereIn, listRecordsWhere: mocks.listRecordsWhereIn }) };
});
vi.mock('@/lib/learning/sense-localizations', () => ({ projectSensesForNativeLanguage: mocks.project }));

vi.mock('@/lib/learning/profile', () => ({
  getSessionUser: mocks.getSessionUser,
  getActiveLanguageProfile: mocks.getActiveLanguageProfile,
  getDailyNewCardsQuota: () => 10,
}));

import { getWordsData } from '@/lib/learning/words';
import { LanguageContextError } from '@/lib/learning/native-language';

describe('getWordsData paginated path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSessionUser.mockResolvedValue({ id: 'user-a', fields: { timezone: 'UTC' } });
    mocks.getActiveLanguageProfile.mockResolvedValue({ id: 'profile-a', fields: { language_code: 'en', weekly_word_goal: 50 } });
    mocks.getWordsPageV2.mockResolvedValue({
      words: [], page: 1, totalPages: 1, totalFiltered: 0,
      summary: { totalWords: 0, totalUses: 0, weeklyNew: 0, toReview: 0, correctedWords: 0, newWords: 0, learningWords: 0, reviewWords: 0, difficultWords: 0, strongWords: 0, unusedWords: 0 },
      dailyQueue: { dueCount: 0, newCount: 0, sessionCardCount: 0, remainingCount: 0, newAvailable: 0, introducedToday: 0, quota: 10, estimatedMinutes: 0, difficultCount: 0 },
    });
    mocks.listRecordsWhereAll.mockRejectedValue(new Error('full scan forbidden'));
    mocks.getPendingWordLocalizations.mockResolvedValue(['word-a']);
    mocks.listRecordsWhereIn.mockImplementation(async (table: string) => table === 'words'
      ? [{ id: 'word-a', fields: { user_id: 'user-a', language_profile_id: 'profile-a', translation: 'orilla', translation_locale: 'es' } }] : []);
    mocks.project.mockResolvedValue(new Map());
  });

  it('uses only the aggregate page RPC for normal web/mobile pages', async () => {
    const result = await getWordsData('review', 'Ação', 1);

    expect(mocks.getWordsPageV2).toHaveBeenCalledOnce();
    expect(mocks.getWordsPageV2).toHaveBeenCalledWith({
      nativeLanguageCode: 'pt-BR', profileId: 'profile-a', filter: 'review', query: 'acao', page: 1, pageSize: 20,
    });
    expect(mocks.listRecordsWhereAll).not.toHaveBeenCalled();
    expect(result).toMatchObject({ filter: 'review', languageCode: 'en', query: 'Ação', summary: { weeklyGoal: 50 } });
  });

  it('fills a bounded pending batch and retries search without scanning the whole vocabulary', async () => {
    mocks.getWordsPageV2.mockRejectedValueOnce(new LanguageContextError('translation_unavailable', 503));
    await getWordsData('all', 'margem', 1);
    expect(mocks.getPendingWordLocalizations).toHaveBeenCalledWith('profile-a', 'pt-BR', 5);
    expect(mocks.getWordsPageV2).toHaveBeenCalledTimes(2);
    expect(mocks.project).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-a', profileId: 'profile-a', nativeLanguageCode: 'pt-BR' }));
    expect(mocks.listRecordsWhereAll).not.toHaveBeenCalled();
  });

  it('checks ownership before preparing search glosses', async () => {
    mocks.getWordsPageV2.mockRejectedValueOnce(new LanguageContextError('translation_unavailable', 503));
    mocks.listRecordsWhereIn.mockResolvedValue([{ id: 'word-a', fields: { user_id: 'other', language_profile_id: 'profile-a' } }]);
    await expect(getWordsData('all', 'margem', 1)).rejects.toMatchObject({ code: 'sense_not_found', status: 404 });
    expect(mocks.project).not.toHaveBeenCalled();
  });
});

