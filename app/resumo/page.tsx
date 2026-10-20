import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { IconBubble } from "@/components/IconBubble";
import { ListRow } from "@/components/ListRow";
import { MetricGrid } from "@/components/MetricGrid";
import { ResumoConfetti } from "@/components/ResumoConfetti";
import { ResumoPracticeCta } from "@/components/ResumoPracticeCta";
import { ScreenHeader } from "@/components/ScreenHeader";
import { LearningStateError } from "@/lib/learning/access";
import { getConversationSummary } from "@/lib/learning/feedback";
import { formatSavedWordMeta } from "@/lib/learning/vocabulary-picker-ui";
import { VocabularyPicker } from "@/components/VocabularyPicker";
import { getServerUi } from "@/components/server-ui";

export const dynamic = "force-dynamic";

type SummaryPageProps = {
  searchParams?: Promise<{
    conversationId?: string;
  }>;
};

export default async function SummaryPage({ searchParams }: SummaryPageProps) {
  const { t } = await getServerUi();
  const params = await searchParams;
  const conversationId = params?.conversationId;

  if (!conversationId) {
    return <SummaryUnavailable message={t('wu.summary.noConversation')} />;
  }

  let data: Awaited<ReturnType<typeof getConversationSummary>>;
  try {
    data = await getConversationSummary(conversationId);
  } catch (error) {
    if (error instanceof LearningStateError && (error.status === 404 || error.status === 409)) {
      return <SummaryUnavailable message={error.message} />;
    }
    throw error;
  }

  const feedback = data.dailyFeedback;
  const duration = Math.max(1, Math.round(Number(data.conversation.fields.duration_seconds) / 60));
  const words = data.words.slice(0, 5);
  const correctionsCount = data.corrections.length;
  const topicTitle = data.topicTitle;
  const learnerName = data.user.fields.Name?.trim() || data.user.fields.name?.trim() || t('wu.profile.yourName');
  const metrics = [
    {
      value: `${feedback.fields.correction_score}/10`,
      label: t('wu.summary.appliedCorrections'),
      talkitoIcon: "check-stamp" as const,
      tone: "primary" as const
    },
    {
      value: `+${feedback.fields.new_words_count}`,
      label: t('wu.summary.newWords'),
      talkitoIcon: "listening-bubble" as const,
      tone: "info" as const
    },
    {
      value: String(correctionsCount),
      label: t('wu.summary.recurringErrors'),
      talkitoIcon: "clock-timer" as const,
      tone: "warning" as const
    },
    {
      value: String(data.unusedWordCount),
      label: t('wu.summary.neverUsed'),
      talkitoIcon: "book-open" as const,
      tone: "info" as const
    }
  ];

  return (
    <AppShell activeNav="chat" section="chat">
      <ResumoConfetti />
      <ScreenHeader title={t('wu.summary.finished')} subtitle={t('wu.summary.savedToCalendar', { duration: String(duration) })} />
      <section className="section">
        <div className="celebration-hero pop-in">
          <IconBubble talkitoIcon="check-stamp" tone="primary" />
          <div className="row-copy">
            <div className="row-title">{t('wu.summary.wellDone', { name: learnerName })}</div>
            <div className="row-meta">{topicTitle}</div>
          </div>
        </div>
      </section>
      <section className="section">
        <MetricGrid metrics={metrics} />
      </section>
      <section className="section">
        <h2 className="section-title">{t('wu.summary.todayFeedback')}</h2>
        <div className="soft-card">
          <p className="card-copy">{feedback.fields.strengths}</p>
          <p className="card-copy mt-3">{feedback.fields.recommended_focus}</p>
        </div>
      </section>
      <VocabularyPicker conversationId={conversationId} />
      <section className="section">
        <h2 className="section-title">{t('wu.summary.savedWords')}</h2>
        <div className="row-list">
          {words.length > 0 ? (
            words.map((word) => (
              <ListRow
                key={word.id}
                title={word.fields.display_text || word.fields.lemma}
                meta={formatSavedWordMeta(word, data.wordSensesUsage)}
                talkitoIcon="listening-bubble"
                tone="primary"
              />
            ))
          ) : (
            <div className="row-meta">{t('wu.summary.noWords')}</div>
          )}
        </div>
      </section>
      {words.length > 0 ? (
        <section className="section">
          <ResumoPracticeCta wordIds={data.words.map((word) => word.id)} />
        </section>
      ) : null}
      <div className="choice-list">
        <Link className="outline-button full-button" href="/calendario">
          {t('wu.summary.viewCalendar')}
        </Link>
      </div>
    </AppShell>
  );
}

async function SummaryUnavailable({ message }: { message: string }) {
  const { t } = await getServerUi();
  return (
    <AppShell activeNav="chat" section="chat">
      <section className="section empty-state summary-unavailable">
        <IconBubble talkitoIcon="alert-badge" tone="info" />
        <h1 className="title">{t('wu.summary.unavailable')}</h1>
        <p className="row-meta">{message}</p>
        <div className="choice-list summary-unavailable-actions">
          <Link className="green-button full-button" href="/">
            {t('wu.summary.chooseTopic')}
          </Link>
          <Link className="outline-button full-button" href="/chat">
            {t('wu.summary.backChat')}
          </Link>
        </div>
      </section>
    </AppShell>
  );
}
