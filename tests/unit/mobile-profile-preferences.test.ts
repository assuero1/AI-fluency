import { describe, expect, it } from 'vitest';

import { applyPreferenceToProfileCache, languageTransitionTarget, preferencesFromProfile } from '../../mobile/src/features/profile/preferences';

const profile = {
  user: { id: 'user-a', name: 'Ana', timezone: 'America/Sao_Paulo', activeLanguageId: 'en', dailyGoalMinutes: 15, reminderHour: 20 },
  activeProfile: { id: 'en', languageCode: 'en', languageName: 'Inglês', level: 'Avançado', learningGoal: 'Trabalho', correctionStyle: 'Corrigir no final', audioEnabled: true, transcriptEnabled: false, calendarMemoryEnabled: false, weeklyConversationGoal: 4, weeklyWordGoal: 80 },
  languageProfiles: [{ id: 'en', languageCode: 'en', languageName: 'Inglês', level: 'Avançado' }],
};

describe('mobile profile preference isolation', () => {
  it('hydrates every persisted preference from the active profile', () => {
    expect(preferencesFromProfile(profile)).toEqual({
      level: 'Avançado', correctionStyle: 'Corrigir no final', audioEnabled: true, transcriptEnabled: false,
      calendarMemoryEnabled: false, dailyGoalMinutes: 15, reminderHour: 20,
    });
  });

  it('updates user preferences in the user cache and language preferences only in activeProfile', () => {
    const daily = applyPreferenceToProfileCache(profile, { dailyGoalMinutes: 30 });
    expect(daily.user.dailyGoalMinutes).toBe(30);
    expect(daily.activeProfile).not.toHaveProperty('dailyGoalMinutes');

    const transcript = applyPreferenceToProfileCache(profile, { transcriptEnabled: true });
    expect(transcript.activeProfile?.transcriptEnabled).toBe(true);
    expect(transcript.user).not.toHaveProperty('transcriptEnabled');
  });

  it('does not merge the old language preferences into a language list row', () => {
    const profileWithSpanish = { ...profile, languageProfiles: [...profile.languageProfiles, { id: 'es', languageCode: 'es', languageName: 'Espanhol', level: 'Iniciante' }] };
    const target = languageTransitionTarget(profileWithSpanish, 'es');
    expect(target).toEqual({ id: 'es', languageCode: 'es', languageName: 'Espanhol', level: 'Iniciante' });
    expect(target).not.toHaveProperty('correctionStyle');
    expect(target).not.toHaveProperty('transcriptEnabled');
    expect(profileWithSpanish.activeProfile?.correctionStyle).toBe('Corrigir no final');
  });
});
