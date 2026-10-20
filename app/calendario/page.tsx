import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { getServerUi } from "@/components/server-ui";
import { CalendarPracticeButton, CalendarTopicButton } from "@/components/CalendarPracticeButton";
import { EmptyState } from "@/components/EmptyState";
import { IconBubble } from "@/components/IconBubble";
import { Pill } from "@/components/Pill";
import { ScreenHeader } from "@/components/ScreenHeader";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { getCalendarData } from "@/lib/learning/feedback";

export const dynamic = "force-dynamic";

type CalendarPageProps = {
  searchParams?: Promise<{ month?: string }>;
};

export default async function CalendarPage({ searchParams }: CalendarPageProps) {
  const { t, locale } = await getServerUi();
  const params = await searchParams;
  const calendar = await getCalendarData(params?.month);
  const latest = calendar.latestFeedback;
  const latestDate = latest ? toDateKey(latest.fields.date) : "";
  const suggestions = calendar.suggestedTopics;
  const today = new Date().toISOString().slice(0, 10);
  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${calendar.month}-01T12:00:00Z`));
  const weekdayLabels = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + index))));

  return (
    <AppShell activeNav="calendario" section="calendario">
      <ScreenHeader title={t('wu.calendar.title')} subtitle={t('wu.calendar.subtitle')} />
      <section className="section">
        <div className="calendar-month-nav">
          <Link aria-label={t('wu.calendar.previousMonth')} className="calendar-month-button" href={`/calendario?month=${calendar.previousMonth}`}>
            <ChevronLeft aria-hidden="true" size={18} />
          </Link>
          <div>
            <div className="calendar-month-title">{capitalize(monthLabel)}</div>
            <div className="calendar-month-meta">
              {t('wu.calendar.feedbacks', { count: calendar.feedbackCount })} · {t('wu.calendar.conversations', { count: calendar.conversationCount })}
              {calendar.streak > 0 ? ` · ${t('wu.calendar.streak', { count: calendar.streak })}` : null}
            </div>
          </div>
          <Link aria-label={t('wu.calendar.nextMonth')} className="calendar-month-button" href={`/calendario?month=${calendar.nextMonth}`}>
            <ChevronRight aria-hidden="true" size={18} />
          </Link>
        </div>
        <div className="calendar-grid calendar-grid-interactive mt-5">
          {weekdayLabels.map((day, index) => (
            <div className="calendar-weekday" key={`${day}-${index}`}>
              {day}
            </div>
          ))}
          {Array.from({ length: calendar.firstWeekday }, (_, index) => (
            <div className="calendar-empty" key={`empty-${index}`} />
          ))}
          {calendar.days.map((day) => {
            const isToday = day.date === today;
            const className = [
              "calendar-day",
              day.hasFeedback || day.flashcardWords > 0 || day.hasPractice || day.intensity > 0 ? "has-note" : "",
              day.intensity > 0 ? `heat-${day.intensity}` : "",
              isToday ? "today" : ""
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <Link
                aria-current={isToday ? "date" : undefined}
                aria-label={`${formatDate(day.date, locale)}${isToday ? `, ${t('wu.calendar.today')}` : ""}${day.hasFeedback ? `, ${t('wu.calendar.withFeedback')}` : ""}${day.hasPractice ? `, ${t('ma.calendar.withPractice')}` : ""}${day.flashcardWords ? `, ${t('wu.calendar.wordsReviewed', { count: day.flashcardWords })}` : ""}`}
                className={className}
                href={`/calendario/${day.date}`}
                key={day.date}
              >
                {day.day}
                {day.hasFeedback || day.flashcardWords || day.hasPractice || day.intensity > 0 ? <span className="calendar-note-dot" aria-hidden="true" /> : null}
              </Link>
            );
          })}
        </div>
        <div className="calendar-heat-legend" aria-hidden="true">
          {t('wu.calendar.less')} <span /><span /><span /><span /> {t('wu.calendar.more')}
        </div>
      </section>

      <section className="section">
        <div className="calendar-feedback-card">
          <div className="top-row"><div><div className="eyebrow">{t('wu.calendar.monthPractice')}</div><div className="title">{formatDuration(calendar.totalPracticeSeconds)}</div></div><TalkitoIcon name="clock-timer" size={28} /></div>
          <div className="level-pills"><Pill tone="info">{t('wu.calendar.lastSevenDays', { duration: formatDuration(calendar.weekPracticeSeconds) })}</Pill></div>
          <p className="row-meta">{t('wu.calendar.practiceTotal', { month: monthLabel })}</p>
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">{t('wu.calendar.conversationMemory')}</h2>
        {latestDate ? (
          <div className="card">
            <Link className="settings-row" href={`/calendario/${latestDate}`}>
              <div>
                <div className="row-title">{t('wu.calendar.lastPractice')}</div>
                <div className="row-meta">{latestDate}</div>
              </div>
              <ChevronRight aria-hidden="true" size={18} />
            </Link>
            <CalendarPracticeButton date={latestDate} />
          </div>
        ) : (
          <EmptyState
            talkitoIcon="calendar-desk"
            title={t('wu.calendar.emptyTitle')}
            description={t('wu.calendar.emptyHint')}
          />
        )}
      </section>

      <section className="section">
        <h2 className="section-title">{t('wu.calendar.suggested')}</h2>
        <div className="row-list">
          {suggestions.length > 0 ? (
            suggestions.slice(0, 3).map((item, index) => (
              <div className="list-row" key={`${item.title}-${index}`}>
                <IconBubble talkitoIcon={index === 0 ? "target" : "listening-bubble"} tone={index === 0 ? "primary" : "info"} />
                <div className="row-copy">
                  <div className="row-title">{item.title}</div>
                  <div className="row-meta">{item.reason}</div>
                </div>
                <CalendarTopicButton reason={item.reason} title={item.title} />
              </div>
            ))
          ) : (
            <div className="row-meta">{t('wu.calendar.noSuggestions')}</div>
          )}
        </div>
      </section>
    </AppShell>
  );
}

function capitalize(value: string) {
  return value ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(value));
}

function toDateKey(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toISOString().slice(0, 10);
}

function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}min`;
}
