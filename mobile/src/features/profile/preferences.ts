type PreferenceProfile = {
  user: { dailyGoalMinutes?: number; reminderHour?: number | null } & Record<string, unknown>;
  activeProfile: ({ level: string; correctionStyle: string; audioEnabled?: boolean; transcriptEnabled: boolean; calendarMemoryEnabled: boolean } & Record<string, unknown>) | null;
  languageProfiles: ({ id: string } & Record<string, unknown>)[];
} & Record<string, unknown>;

export type ProfilePreferences = {
  level: string;
  correctionStyle: string;
  audioEnabled: boolean;
  transcriptEnabled: boolean;
  calendarMemoryEnabled: boolean;
  dailyGoalMinutes: number;
  reminderHour: number | null;
};

export function preferencesFromProfile(profile: PreferenceProfile): ProfilePreferences {
  return {
    level: profile.activeProfile?.level ?? 'Intermediário (B1)',
    correctionStyle: profile.activeProfile?.correctionStyle ?? 'Corrigir sempre',
    audioEnabled: profile.activeProfile?.audioEnabled ?? true,
    transcriptEnabled: profile.activeProfile?.transcriptEnabled ?? true,
    calendarMemoryEnabled: profile.activeProfile?.calendarMemoryEnabled ?? true,
    dailyGoalMinutes: profile.user.dailyGoalMinutes ?? 15,
    reminderHour: profile.user.reminderHour ?? null,
  };
}

export function applyPreferenceToProfileCache<T extends PreferenceProfile>(profile: T, next: Partial<ProfilePreferences>): T {
  const { dailyGoalMinutes, reminderHour, ...languagePreferences } = next;
  return {
    ...profile,
    user: {
      ...profile.user,
      ...(dailyGoalMinutes === undefined ? {} : { dailyGoalMinutes }),
      ...(reminderHour === undefined ? {} : { reminderHour }),
    },
    activeProfile: profile.activeProfile
      ? { ...profile.activeProfile, ...languagePreferences }
      : null,
  } as T;
}

export function languageTransitionTarget(profile: PreferenceProfile, profileId: string) {
  const target = profile.languageProfiles.find((language) => language.id === profileId);
  return target ? { ...target } : null;
}
