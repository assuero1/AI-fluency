"use client";

import { useEffect } from "react";
import { TalkitoIcon } from "./TalkitoIcon";
import { burstConfetti } from "@/lib/client/confetti";
import { playSound } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";
import { ModalDialog } from "./ModalDialog";
import { useUiLanguage } from './LanguageProvider';

export function MilestoneModal({ streak, onAck }: { streak: number; onAck: () => void }) {
  const { t } = useUiLanguage();
  useEffect(() => {
    playSound("achievement");
    vibrate("celebrate");
    burstConfetti({ particles: 150 });
  }, []);

  return (
    <ModalDialog className="milestone-modal" onClose={onAck} titleId="milestone-title">
      <div className="flashcard-trophy celebrate"><TalkitoIcon name="streak-flame" size={36} /></div>
      <h2 className="section-title" id="milestone-title">{t('wu.misc.milestone', { count: streak })}</h2>
      <p className="row-meta">{t('wu.misc.milestoneHint')}</p>
      <button className="green-button full-button" data-autofocus onClick={onAck} type="button">{t('wu.misc.milestoneAction')}</button>
    </ModalDialog>
  );
}
