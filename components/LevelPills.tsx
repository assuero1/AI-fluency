"use client";
import { translateUi, type InterfaceLocale } from "@talkito/contracts";
import { useUiLanguage } from "./LanguageProvider";

import { LANGUAGE_LEVELS, LanguageLevel } from "@/lib/learning/levels";
import { Pill } from "./Pill";

export function LevelPills({ level, onChange, locale: previewLocale }: { locale?: InterfaceLocale; level: string; onChange: (level: LanguageLevel) => void }) {
  const language = useUiLanguage();
  const locale = previewLocale ?? language.locale;
  return (
    <div aria-label={translateUi(locale, 'onboarding.levelGroup')} className="level-pills" role="group">
      {LANGUAGE_LEVELS.map((option, index) => (
        <button aria-pressed={option === level} className="plain-button" key={option} onClick={() => onChange(option)} type="button">
          <Pill tone={option === level ? "primary" : "default"}>{translateUi(locale, (['choice.level.beginner','choice.level.intermediate','choice.level.advanced'] as const)[index])}</Pill>
        </button>
      ))}
    </div>
  );
}
