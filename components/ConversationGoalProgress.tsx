"use client";

import { useEffect, useRef } from "react";
import type { MessageGoalProgress } from "@/lib/learning/chat-contracts";
import { burstConfetti } from "@/lib/client/confetti";
import { playSound } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";
import { useUiLanguage } from './LanguageProvider';

type ConversationGoalProgressProps = {
  progress: MessageGoalProgress;
  readOnly?: boolean;
};

export function ConversationGoalProgress({ progress, readOnly = false }: ConversationGoalProgressProps) {
  const { t } = useUiLanguage();
  // Inicializa com o estado atual: recarregar uma conversa cuja meta JÁ estava
  // batida não pode disparar festa de novo — só a transição em tempo real.
  const wasReached = useRef(progress.reached);

  useEffect(() => {
    if (progress.enabled && progress.reached && !wasReached.current && !readOnly) {
      wasReached.current = true;
      playSound("goal");
      vibrate("success");
      burstConfetti({ particles: 70 });
    }
  }, [progress.enabled, progress.reached, readOnly]);

  if (!progress.enabled) return null;

  return (
    <section
      aria-label={t('wu.misc.goal')}
      className={`message-goal${progress.reached ? " reached reached-fireworks" : ""}`}
    >
      <div className="message-goal-copy">
        <strong>{progress.reached ? t('wu.misc.goalReached') : t('wu.misc.goalProgress', { sent: String(progress.sent), target: String(progress.target) })}</strong>
        <span>
          {progress.reached
            ? readOnly
              ? t('wu.misc.goalDoneReadOnly')
              : t('wu.misc.goalDoneActive')
            : t('wu.misc.goalRemaining', { count: progress.remaining })}
        </span>
      </div>
      <div
        aria-label={t('wu.misc.goalPercent', { percent: String(progress.percent) })}
        aria-valuemax={progress.target}
        aria-valuemin={0}
        aria-valuenow={Math.min(progress.sent, progress.target)}
        className="message-goal-track"
        role="progressbar"
      >
        <span className="progress-fill" style={{ transform: `scaleX(${progress.percent / 100})` }} />
      </div>
    </section>
  );
}
