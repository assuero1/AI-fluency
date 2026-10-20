"use client";

import { StartFlashcardsWithWords } from "./StartFlashcardsWithWords";
import { TalkitoIcon } from "./TalkitoIcon";
import { useUiLanguage } from './LanguageProvider';

export function ResumoPracticeCta({ wordIds }: { wordIds: string[] }) {
  const { t } = useUiLanguage();
  const capped = wordIds.slice(0, 30);
  if (!capped.length) return null;
  return (
    <div className="resumo-zeigarnik-card">
      <p className="row-meta zeigarnik-text">
        <TalkitoIcon name="brain" size={18} className="inline-block mr-1.5 align-text-bottom" /> <strong>{t('wu.misc.reinforce', { count: capped.length })}</strong>
      </p>
      <StartFlashcardsWithWords
        label={t('wu.misc.reinforceAction', { count: capped.length })}
        wordIds={capped}
      />
    </div>
  );
}
