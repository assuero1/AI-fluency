import { describe, expect, it, vi } from 'vitest';
const list = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase/client', () => ({ getTeableClient: () => ({ listRecordsWhereAll: list }) }));
vi.mock('../../lib/learning/profile', () => ({
  getSessionUser: async () => ({ id: 'audit-user', fields: { timezone: 'America/Sao_Paulo', native_language_code: 'pt-BR' } }),
  getActiveLanguageProfile: async () => ({ id: 'audit-profile', fields: { language_code: 'en' } }),
}));
vi.mock('../../lib/learning/language-context', () => ({
  getLanguageRequest: async () => ({}), assertOriginalContentCompatibility: vi.fn(),
}));
import { getDailyFeedback } from '../../lib/learning/feedback';

describe('audit: calendar day persisted training data', () => {
  it('includes completed sessions in the local day and exact user/profile scope', async () => {
    const session = (id: string, type: string, status: string, ended_at: string) => ({ id, fields: { type, status, ended_at, duration_seconds: 62 } });
    list.mockImplementation(async (table, filters) => {
      expect(filters).toEqual([{ field: 'user_id', value: 'audit-user' }, { field: 'language_profile_id', value: 'audit-profile' }]);
      return table === 'practiceSessions' ? [
        session('review', 'flashcards', 'completed', '2026-10-15T01:00:00Z'),
        session('new', 'new_words', 'completed', '2026-10-14T12:00:00Z'),
        session('next-day', 'flashcards', 'completed', '2026-10-15T04:00:00Z'),
        session('active', 'flashcards', 'active', '2026-10-14T12:00:00Z'),
        session('mirror', 'conversation', 'completed', '2026-10-14T12:00:00Z'),
      ] : [];
    });
    const data = await getDailyFeedback('2026-10-14');
    expect(data?.completedPracticeSessions).toEqual([
      { id: 'review', type: 'flashcards', durationSeconds: 62 },
      { id: 'new', type: 'new_words', durationSeconds: 62 },
    ]);
    expect(data?.feedback).toBeNull();
  });
});
