import { expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ configuration: '{}' }));
vi.mock('../../lib/supabase/client', () => ({ getTeableClient: () => ({ listRecordsWhereAll: async (table: string) => table === 'practiceSessions' ? [{ id: 'fixture-session', fields: { status: 'completed', type: 'new_words', selected_word_count: 25, configuration_json: state.configuration } }] : [] }) }));
import { previewAchievements } from '../../lib/learning/achievements';
it('does not unlock a new-spelling achievement from completed meaning targets, while preserving legacy', async () => {
  state.configuration = JSON.stringify({ vocabularyLearningPolicy: 'sense-curriculum-v1', curriculumTargets: Array.from({ length: 25 }, (_, i) => ({ wordId: `fixture-${i}`, senseId: `fixture-sense-${i}`, kind: 'new_sense' })) });
  expect((await previewAchievements('fixture-owner')).some(row => row.key === 'new_words_25')).toBe(false);
  state.configuration = '{}';
  expect((await previewAchievements('fixture-owner')).some(row => row.key === 'new_words_25')).toBe(true);
});
