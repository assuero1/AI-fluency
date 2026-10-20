import { describe, expect, it } from 'vitest';
import { buildDailyQuests } from '@/lib/learning/quests';
import { buildSuggestions } from '@/lib/learning/home';
const input = { userId: 'owner', dayStamp: '2026-10-10', conversationsToday: 1, flashcardsToday: 1, bestFlashcardScoreToday: 90, newWordsToday: 3, minutesToday: 15, queueSessionCardCount: 0 };
describe('server UI presentation language', () => {
 it('changes quest labels without changing identity, progress or XP', () => {
  const pt = buildDailyQuests(input); const en = buildDailyQuests(input, 'en-US');
  expect(en.map(({ title, ...rest }) => rest)).toEqual(pt.map(({ title, ...rest }) => rest));
  expect(en.map(q => q.title)).not.toEqual(pt.map(q => q.title));
 });
 it('keeps saved topic content and exposes its original native language', () => {
  const topic = { id: 'topic', fields: { title: 'Minha rotina', reason: 'Conte sua rotina', source: 'user_custom', native_language_code: 'pt-BR' } };
  const result = buildSuggestions([topic as never], null, [], null, 'es-ES');
  expect(result[0]).toMatchObject({ title: 'Minha rotina', reason: 'Conte sua rotina', badge: 'Tu tema', nativeLanguageCode: 'pt-BR' });
 });
});

it('localizes achievement presentation without replacing rules or keys', async () => {
 const { ACHIEVEMENTS, localizedAchievements } = await import('@/lib/learning/achievements');
 const en = localizedAchievements('en-US'); const es = localizedAchievements('es-ES');
 expect(en.map(a => a.key)).toEqual(ACHIEVEMENTS.map(a => a.key));
 expect(en[0].title).toBe('First conversation');
 expect(es[0].title).toBe('Primera conversación');
 expect(en.every((a, i) => a.check === ACHIEVEMENTS[i].check && a.progress === ACHIEVEMENTS[i].progress)).toBe(true);
});

it('localizes level progress while preserving measured percentages', async () => {
 const { computeLevelProgress } = await import('@/lib/learning/level');
 const input = { level: 'Iniciante', wordsConsolidated: 20, avgFluency: 3, xpTotal: 10 };
 const pt = computeLevelProgress(input); const en = computeLevelProgress({ ...input, locale: 'en-US' });
 expect(en.percent).toBe(pt.percent);
 expect(en.code).toBe(pt.code);
 expect(en.missing).toContain('consolidated words');
 expect(computeLevelProgress({ ...input, avgFluency: null, locale: 'es-ES' }).missing).toContain('Completa una conversación');
});
