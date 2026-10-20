"use client";
import { useUiLanguage } from "./LanguageProvider";

import { Check, Target } from "lucide-react";

type QuestView = {
  key: string;
  title: string;
  target: number;
  progress: number;
  complete: boolean;
};

export function QuestList({ quests }: { quests: QuestView[] }) {
  const { t } = useUiLanguage();
  if (!quests.length) return null;
  return <section className="section" aria-label={t("home.quests")}>
    <h2 className="section-title">{t("home.quests")}</h2>
    <div className="row-list">
      {quests.map((quest) => <div className={`list-row${quest.complete ? " quest-complete" : ""}`} key={quest.key}>
        <span className={`icon-circle ${quest.complete ? "green" : ""}`}><Check aria-hidden="true" size={24} /></span>
        <div className="row-copy">
          <div className="row-title">{quest.title}</div>
          <div className="row-meta">{quest.target > 1 ? `${quest.progress}/${quest.target}` : quest.complete ? t("home.questComplete") : t("home.pending")}</div>
        </div>
        <Target aria-hidden="true" className="filter-icon" size={20} />
      </div>)}
    </div>
  </section>;
}
