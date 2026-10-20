import { describe, expect, it } from "vitest";
import {
  buildLanguageSelectionPayload,
  buildOnboardingPayload,
  languageCode,
  initialLanguageSelection,
  savedLevelForLanguage,
} from "../../mobile/src/features/onboarding/form";

describe("mobile onboarding form", () => {
  it("maps the language badge to the backend code", () => {
    expect(languageCode("EN")).toBe("en");
    expect(languageCode("ZH")).toBe("zh");
  });

  it("builds the same payload used by the web onboarding", () => {
    expect(buildOnboardingPayload({
      name: "  Ana  ",
      language: { code: "ES", title: "Espanhol" },
      level: "Intermediário (B1)",
      goal: "Viajar com mais confiança.",
      correctionStyle: "Corrigir sempre",
      audioEnabled: true,
      transcriptEnabled: false,
      calendarMemoryEnabled: true,
      timezone: "America/Sao_Paulo"
    })).toEqual({
      name: "Ana",
      timezone: "America/Sao_Paulo",
      language_code: "es",
      language_name: "Espanhol",
      level: "Intermediário (B1)",
      learning_goal: "Viajar com mais confiança.",
      correction_style: "Corrigir sempre",
      audio_enabled: true,
      transcript_enabled: false,
      calendar_memory_enabled: true,
      weekly_conversation_goal: 7,
      weekly_word_goal: 500,
      mode: "onboarding"
    });
  });

  it("restores a saved level when an existing language is selected", () => {
    const levels = [
      { languageCode: "en", level: "Avançado" },
      { languageCode: "es", level: "Iniciante" },
    ];
    expect(savedLevelForLanguage("ES", levels, "Intermediário (B1)")).toBe("Iniciante");
    expect(savedLevelForLanguage("FR", levels, "Intermediário (B1)")).toBe("Intermediário (B1)");
  });

  it("derives the first language frame directly from the active profile", () => {
    expect(initialLanguageSelection({ languageCode: "ES", level: "Iniciante" })).toEqual({
      languageIndex: 1,
      level: "Iniciante",
    });
  });

  it("switches or adds a language without resending name or resetting profile goals", () => {
    expect(buildLanguageSelectionPayload({
      language: { code: "ES", title: "Espanhol" },
      level: "Iniciante",
      timezone: "America/Sao_Paulo",
      initialProfile: {
        learningGoal: "Viajar com mais confiança.",
        correctionStyle: "Corrigir no final",
        audioEnabled: true,
        transcriptEnabled: false,
        calendarMemoryEnabled: true,
        weeklyConversationGoal: 4,
        weeklyWordGoal: 80,
      },
    })).toEqual({
      name: undefined,
      timezone: "America/Sao_Paulo",
      language_code: "es",
      language_name: "Espanhol",
      level: "Iniciante",
      learning_goal: "Viajar com mais confiança.",
      correction_style: "Corrigir no final",
      audio_enabled: true,
      transcript_enabled: false,
      calendar_memory_enabled: true,
      weekly_conversation_goal: 4,
      weekly_word_goal: 80,
      mode: "language",
    });
  });
});

it('adds the native preference and expected version without translating stored enum values', () => {
  const result = buildOnboardingPayload({ name: 'Ana', language: { code: 'FR', title: 'Francês' }, level: 'Iniciante', goal: 'Viajar com mais confiança.', correctionStyle: 'Corrigir sempre', audioEnabled: true, transcriptEnabled: true, calendarMemoryEnabled: false, timezone: 'UTC', nativeLanguageCode: 'es', expectedLanguageSettingsVersion: 4 });
  expect(result).toMatchObject({ native_language_code: 'es', expectedLanguageSettingsVersion: 4, language_code: 'fr', level: 'Iniciante', correction_style: 'Corrigir sempre' });
});
