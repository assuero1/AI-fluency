"use client";
import { useUiLanguage } from "./LanguageProvider";

import { TalkitoIcon } from "./TalkitoIcon";

type HomeTodayCardProps = {
  streak: number;
  practicedToday: boolean;
  goalMinutes: number;
  minutesToday: number;
  percent: number;
  complete: boolean;
  weekConversations: number;
  weekConversationGoal: number;
  onStartPractice: () => void;
};

// Card "Hoje": substitui o antigo banner de lembrete — persiste depois de
// cumprido (check verde) e mostra a meta semanal de conversas. O streak em
// pill mora no ScreenHeader; aqui ele só aparece no texto motivacional.
export function HomeTodayCard(props: HomeTodayCardProps) {
  const { t, locale } = useUiLanguage();
  return <section className="section home-today" aria-label={t("home.today")}>
    <div className="top-row">
      <div className="row-title">{t("home.todayLabel")}</div>
      <div className="row-meta">{t('home.goalMinutes', { minutes: new Intl.NumberFormat(locale).format(props.goalMinutes) })}</div>
    </div>
    <div className="word-big">
      {props.complete ? (
        <span className="inline-flex items-center gap-1.5">
          {t("home.completed")} <TalkitoIcon name="party-popper" size={26} />
        </span>
      ) : (
        t('home.minuteProgress', { done: new Intl.NumberFormat(locale).format(props.minutesToday), goal: new Intl.NumberFormat(locale).format(props.goalMinutes) })
      )}
    </div>
    <div className="progress-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={props.percent} aria-label={t('home.goalPercent', { percent: String(props.percent) })}>
      <span className="progress-fill" style={{ transform: `scaleX(${props.percent / 100})` }} />
    </div>
    <p className="row-meta">
      {props.complete
        ? t("home.goalReached")
        : props.streak > 0
          ? t('home.keepStreak', { count: props.streak })
          : t("home.startDay")}
    </p>
    {!props.complete ? (
      <button className="green-button full-button" onClick={props.onStartPractice} type="button">
        <TalkitoIcon name="microphone" size={20} className="inline-block mr-2" /> {t("home.doPractice")}
      </button>
    ) : null}
    <p className="row-meta">{t('home.weekSummary', { done: String(props.weekConversations), goal: String(props.weekConversationGoal) })}</p>
    {props.complete && !props.practicedToday ? (
      <p className="row-meta text-accent">
        <TalkitoIcon name="check-stamp" size={14} className="inline-block mr-1" /> {t("home.streakGuaranteed")}
      </p>
    ) : null}
  </section>;
}
