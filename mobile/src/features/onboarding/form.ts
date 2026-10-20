import type { NativeLanguageCode } from "@talkito/contracts";
export type OnboardingFormState = {
  nativeLanguageCode?: NativeLanguageCode;
  expectedLanguageSettingsVersion?: number;
  name: string;
  language: { code: string; title: string };
  level: string;
  goal: string;
  correctionStyle: string;
  audioEnabled: boolean;
  transcriptEnabled: boolean;
  calendarMemoryEnabled: boolean;
  timezone: string;
};

export const onboardingLanguages = [
  { code: 'EN', title: 'Inglês', meta: 'Conversação, trabalho e viagem' },
  { code: 'ES', title: 'Espanhol', meta: 'Situações reais do dia a dia' },
  { code: 'FR', title: 'Francês', meta: 'Vocabulário e pronúncia' },
  { code: 'IT', title: 'Italiano', meta: 'Conversas leves e cultura' },
  { code: 'JA', title: 'Japonês', meta: 'Conversação, escrita e dia a dia' },
  { code: 'ZH', title: 'Mandarim', meta: 'Pronúncia, tons e conversação' },
  { code: 'HI', title: 'Hindi', meta: 'Conversação, cultura e viagem' },
] as const;

export const onboardingLevels = ['Iniciante', 'Intermediário (B1)', 'Avançado'] as const;

export type LanguageSelectionProfile = {
  learningGoal: string;
  correctionStyle: string;
  audioEnabled: boolean;
  transcriptEnabled: boolean;
  calendarMemoryEnabled: boolean;
  weeklyConversationGoal: number;
  weeklyWordGoal: number;
};

export function languageCode(label: string) {
  return label.toLowerCase();
}

export function initialLanguageSelection(activeProfile: { languageCode: string; level: string }) {
  const index = onboardingLanguages.findIndex(
    (language) => languageCode(language.code) === activeProfile.languageCode.toLowerCase(),
  );
  return {
    languageIndex: index >= 0 ? index : 0,
    level: activeProfile.level,
  };
}

export function buildOnboardingPayload(state: OnboardingFormState) {
  return {
    ...(state.nativeLanguageCode ? { native_language_code: state.nativeLanguageCode, expectedLanguageSettingsVersion: state.expectedLanguageSettingsVersion } : {}),
    name: state.name.trim(),
    timezone: state.timezone,
    language_code: languageCode(state.language.code),
    language_name: state.language.title,
    level: state.level,
    learning_goal: state.goal,
    correction_style: state.correctionStyle,
    audio_enabled: state.audioEnabled,
    transcript_enabled: state.transcriptEnabled,
    calendar_memory_enabled: state.calendarMemoryEnabled,
    weekly_conversation_goal: 7,
    weekly_word_goal: 500,
    mode: 'onboarding' as const,
  };
}

export function savedLevelForLanguage(
  code: string,
  profileLevels: readonly { languageCode: string; level: string }[],
  fallback: string,
) {
  return profileLevels.find((profile) => profile.languageCode.toLowerCase() === languageCode(code))?.level ?? fallback;
}

export function buildLanguageSelectionPayload({ language, level, timezone, initialProfile }: {
  language: { code: string; title: string };
  level: string;
  timezone: string;
  initialProfile: LanguageSelectionProfile;
}) {
  return {
    name: undefined,
    timezone,
    language_code: languageCode(language.code),
    language_name: language.title,
    level,
    learning_goal: initialProfile.learningGoal,
    correction_style: initialProfile.correctionStyle,
    audio_enabled: initialProfile.audioEnabled,
    transcript_enabled: initialProfile.transcriptEnabled,
    calendar_memory_enabled: initialProfile.calendarMemoryEnabled,
    weekly_conversation_goal: initialProfile.weeklyConversationGoal,
    weekly_word_goal: initialProfile.weeklyWordGoal,
    mode: 'language' as const,
  };
}
