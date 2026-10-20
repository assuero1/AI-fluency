import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  activeProfile: {
    id: 'profile-en',
    fields: {
      user_id: 'user-1',
      language_code: 'en',
      language_name: 'Inglês',
      level: 'Avançado',
      learning_goal: 'Trabalho',
      correction_style: 'Corrigir no final',
      audio_enabled: false,
      transcript_enabled: true,
      calendar_memory_enabled: false,
      weekly_conversation_goal: 4,
      weekly_word_goal: 80,
      created_at: '2026-09-08T00:00:00.000Z',
      updated_at: '2026-09-08T00:00:00.000Z',
    },
  },
  user: {
    id: 'user-1',
    fields: {
      Name: 'Ana',
      active_language_id: 'profile-en',
      timezone: 'America/Sao_Paulo',
      daily_goal_minutes: 30,
      reminder_hour: 20,
    },
  },
}));

vi.mock('../../lib/learning/profile', () => ({
  getActiveLanguageProfile: vi.fn(async () => fixtures.activeProfile),
  getDailyNewCardsQuota: vi.fn(() => 20),
  getSessionUser: vi.fn(async () => fixtures.user),
}));

vi.mock('../../lib/settings/status', () => ({
  getConnectionStatus: vi.fn(async () => ({ data: { configured: true }, ai: { configured: true } })),
}));

vi.mock('../../lib/supabase/client', () => ({
  getTeableClient: vi.fn(() => ({
    listRecords: vi.fn(async () => [fixtures.activeProfile]),
  })),
  safeUpdateRecord: vi.fn(),
}));

import { getProfileSettings } from '../../lib/learning/account';
import { buildLanguageSelectionPayload } from '../../mobile/src/features/onboarding/form';

describe('mobile language profile chain', () => {
  beforeEach(() => vi.clearAllMocks());

  it('preserves a disabled audio preference from GET /api/profile through the language payload', async () => {
    const settings = await getProfileSettings();
    expect(settings.activeProfile?.audioEnabled).toBe(false);

    const payload = buildLanguageSelectionPayload({
      language: { code: 'ES', title: 'Espanhol' },
      level: 'Iniciante',
      timezone: settings.user.timezone,
      initialProfile: settings.activeProfile!,
    });
    expect(payload).toMatchObject({
      name: undefined,
      audio_enabled: false,
      learning_goal: 'Trabalho',
      correction_style: 'Corrigir no final',
      transcript_enabled: true,
      calendar_memory_enabled: false,
      weekly_conversation_goal: 4,
      weekly_word_goal: 80,
    });
  });
});
