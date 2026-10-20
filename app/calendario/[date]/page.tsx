import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BackButton } from "@/components/BackButton";
import { CalendarPracticeButton, CalendarTopicButton } from "@/components/CalendarPracticeButton";
import { EmptyState } from "@/components/EmptyState";
import { IconBubble } from "@/components/IconBubble";
import { MetricGrid } from "@/components/MetricGrid";
import { Pill } from "@/components/Pill";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { getDailyFeedback } from "@/lib/learning/feedback";
import { TranslationButton } from "@/components/TranslationButton";
import { getServerUi } from "@/components/server-ui";

export const dynamic = "force-dynamic";

type CalendarDetailPageProps = {
  params: Promise<{ date: string }>;
};

export default async function CalendarDetailPage({ params }: CalendarDetailPageProps) {
  const { t, locale } = await getServerUi();
  const { date } = await params;
  const detail = await getDailyFeedback(date);
  if (!detail) notFound();

  const { feedback, completedConversations, recurringErrors, suggestedTopics } = detail;
  const month = date.slice(0, 7);

  return (
    <AppShell activeNav="calendario" section="calendario">
      <BackButton href={`/calendario?month=${month}`} label={t('wu.calendar.back')} />
      <section className="calendar-detail-heading">
        <IconBubble talkitoIcon="calendar-desk" tone="primary" />
        <div>
          <h1 className="title">{formatLongDate(date, locale)}</h1>
          <p className="subtitle">{t('wu.calendar.practiceMemory')}</p>
        </div>
      </section>

      {feedback ? (
        <>
          <section className="section">
            <MetricGrid
              bordered
              metrics={[
                { value: `${feedback.fields.correction_score}/10`, label: t('wu.common.corrections') },
                { value: `${feedback.fields.fluency_score}/10`, label: t('wu.common.fluency') },
                { value: `+${feedback.fields.new_words_count}`, label: t('wu.common.words') }
              ]}
            />
          </section>

          <section className="section">
            <h2 className="section-title">{t('wu.calendar.observed')}</h2>
            <div className="card card-soft">
              <p className="card-copy">{feedback.fields.strengths}</p>
              <p className="row-meta">{feedback.fields.weaknesses}</p>
              <div className="calendar-focus-line">
                <TalkitoIcon name="target" size={20} />
                <span>{feedback.fields.recommended_focus}</span>
              </div>
              <div className="level-pills">
                {recurringErrors.map((error) => (
                  <Pill key={error} tone="warning">
                    {error}
                  </Pill>
                ))}
                {recurringErrors.length === 0 ? <Pill tone="primary">{t('wu.calendar.goodPace')}</Pill> : null}
              </div>
            </div>
          </section>

          <CalendarPracticeButton date={date} />
        </>
      ) : (
        <section className="section">
          <EmptyState
            talkitoIcon="calendar-desk"
            title={t('wu.calendar.noFeedback')}
            description={t('wu.calendar.noFeedbackHint')}
          />
        </section>
      )}

      {detail.feedbackLanguageHistory.length ? <section className="section">
        <h2 className="section-title">{t('ma.calendar.feedbackHistory')}</h2>
        {detail.feedbackLanguageHistory.map((entry) => <article className="card card-soft" key={entry.conversationId} lang={entry.nativeLanguageCode}>
          <h3 className="card-title">{t('ma.calendar.originalFeedbackLanguage', { language: t(`language.${entry.nativeLanguageCode}`) })}</h3>
          {entry.strengths ? <p className="card-copy">{entry.strengths}</p> : null}
          {entry.weaknesses ? <p className="row-meta">{entry.weaknesses}</p> : null}
          {entry.recommendedFocus ? <p className="card-copy">{entry.recommendedFocus}</p> : null}
          {entry.recurringErrors.map((error, index) => <Pill key={`${index}-${error}`} tone="warning">{error}</Pill>)}
          {entry.suggestedTopics.map((topic, index) => <p key={`${index}-${topic.title}`} className="row-meta">{topic.title} · {topic.reason}</p>)}
          {entry.nativeLanguageCode !== (locale === "es-ES" ? "es" : locale === "en-US" ? "en" : "pt-BR") ? <TranslationButton sourceLanguage={entry.nativeLanguageCode} text={[entry.strengths, entry.weaknesses, entry.recommendedFocus].filter(Boolean).join("\n")} /> : null}
        </article>)}
      </section> : null}

      {detail.completedPracticeSessions.length ? <section className="section">
        <h2 className="section-title">{t('ma.calendar.dayPractice')}</h2>
        <div className="row-list">{detail.completedPracticeSessions.map((practice) => <div className="list-row" key={practice.id}>
          <IconBubble talkitoIcon="book-open" tone="info" />
          <div className="row-copy"><div className="row-title">{t(practice.type === 'new_words' ? 'ma.calendar.newWordsPractice' : 'ma.calendar.flashcardsPractice')}</div></div>
          <Pill><TalkitoIcon name="clock-timer" size={16} /> {Math.round(practice.durationSeconds / 60)} min</Pill>
        </div>)}</div>
      </section> : null}

      <section className="section">
        <h2 className="section-title">{t('wu.calendar.dayConversations')}</h2>
        <div className="row-list">
          {completedConversations.length > 0 ? (
            completedConversations.map((conversation) => (
              <div className="list-row" key={conversation.id}>
                <IconBubble talkitoIcon="listening-bubble" tone="info" />
                <div className="row-copy">
                  <div className="row-title">{conversation.title}</div>
                  <div className="row-meta">{conversation.summary}</div>
                </div>
                <Pill>
                  <TalkitoIcon name="clock-timer" size={16} /> {Math.max(1, Math.round(conversation.durationSeconds / 60))} min
                </Pill>
              </div>
            ))
          ) : (
            <div className="row-meta">{t('wu.calendar.noConversations')}</div>
          )}
        </div>
      </section>

      {suggestedTopics.length > 0 ? (
        <section className="section">
          <h2 className="section-title">{t('wu.calendar.continue')}</h2>
          <div className="row-list">
            {suggestedTopics.slice(0, 3).map((item, index) => (
              <div className="list-row" key={`${item.title}-${index}`}>
                <IconBubble talkitoIcon={index === 0 ? "target" : "listening-bubble"} tone={index === 0 ? "primary" : "info"} />
                <div className="row-copy">
                  <div className="row-title">{item.title}</div>
                  <div className="row-meta">{item.reason}</div>
                </div>
                <CalendarTopicButton reason={item.reason} title={item.title} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </AppShell>
  );
}

function formatLongDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${value}T12:00:00Z`)
  );
}
