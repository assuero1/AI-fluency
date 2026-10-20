"use client";
import { useUiLanguage } from "./LanguageProvider";
import { TalkitoIcon } from "./TalkitoIcon";
import { Pill } from "./Pill";

/** Única renderização de streak do app (ver docs/PADRAO_UI.md). */
export function StreakPill({ streak, className = "" }: { streak: number; className?: string }) {
  const { t } = useUiLanguage();
  return (
    <Pill aria-label={t("practice.streakLabel", { count: streak })} className={className}>
      <TalkitoIcon name="streak-flame" size={16} className="inline-block" />{" "}
      {t("practice.days", { count: streak })}
    </Pill>
  );
}
