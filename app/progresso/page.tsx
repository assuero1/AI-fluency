import { AppShell } from "@/components/AppShell";
import { getServerUi } from "@/components/server-ui";
import { FocusPracticeButton } from "@/components/FocusPracticeButton";
import { IconBubble } from "@/components/IconBubble";
import { ListRow } from "@/components/ListRow";
import { MetricGrid } from "@/components/MetricGrid";
import { Pill } from "@/components/Pill";
import { ScreenHeader } from "@/components/ScreenHeader";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { getProgressData } from "@/lib/learning/progress";
import { MiniChart } from "@/components/MiniChart";

export const dynamic = "force-dynamic";

export default async function ProgressPage() {
  const { t, locale } = await getServerUi();
  const accountNativeLanguageCode = locale === 'es-ES' ? 'es' : locale === 'en-US' ? 'en' : 'pt-BR';
  const progress = await getProgressData();
  const metrics = [
    {
      value: progress.metrics.correctionScore ? `${progress.metrics.correctionScore}/10` : "—",
      label: t('wu.progress.correctionScore'),
      foot: t('wu.progress.sessionsThisMonth', { count: progress.profile.monthlyConversations }),
      talkitoIcon: "check-stamp" as const,
      tone: "primary" as const
    },
    {
      value: String(progress.metrics.flashcardWords),
      label: t('wu.progress.reviewed'),
      foot: t('wu.progress.cardsMinutes', { minutes: String(progress.metrics.flashcardMinutes) }),
      talkitoIcon: "check-stamp" as const,
      tone: "warning" as const
    },
    {
      value: String(progress.metrics.consolidatedWords),
      label: t('wu.progress.consolidated'),
      foot: t('wu.progress.difficultRecovered', { difficult: String(progress.metrics.difficultWords), recovered: String(progress.metrics.recoveredWords) }),
      talkitoIcon: "growth-stairs" as const,
      tone: "info" as const
    }
  ];
  const monthlyFluency = progress.profile.monthlyFluency;
  const fluencyLabel = progress.profile.fluencyChange === null
    ? monthlyFluency
      ? t('wu.progress.recentFluency', { score: String(monthlyFluency) })
      : t('wu.progress.measurePrompt')
    : t('wu.progress.monthFluency', { change: `${progress.profile.fluencyChange >= 0 ? '+' : ''}${progress.profile.fluencyChange}` });

  return (
    <AppShell section="progresso">
      <ScreenHeader title={t('wu.progress.title')} subtitle={t('wu.progress.subtitle')} streak={progress.streak} />
      <section className="section">
        <div className="progress-level-card">
          <div className="top-row">
            <div>
              <div className="word-big text-accent">
                {shortLevel(progress.profile.level)}
              </div>
              <div className="row-title">{longLevel(progress.profile.level)}</div>
            </div>
            <Pill tone="primary">{progress.profile.xpTotal} XP</Pill>
          </div>
          <div className="row-meta">{progress.profile.languageName} · {fluencyLabel}</div>
          <div className="progress-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.profile.levelDetail.percent} aria-label={t('wu.progress.levelPercent', { percent: String(progress.profile.levelDetail.percent), level: progress.profile.levelDetail.label })}>
            <span style={{ width: `${progress.profile.levelDetail.percent}%` }} />
          </div>
          {progress.profile.levelDetail.missing ? (
            <>
              <div className="row-meta">{progress.profile.levelDetail.missing}</div>
              <div className="row-meta">{t('wu.progress.nextLevel', { level: progress.profile.levelDetail.label, code: progress.profile.levelDetail.code })}</div>
            </>
          ) : (
            <div className="row-meta text-accent">{t('wu.progress.levelReached')}</div>
          )}
        </div>
      </section>

      <section className="section">
        <MetricGrid metrics={metrics} />
      </section>

      {progress.charts.fluency.length > 1 ? (
        <section className="section">
          <h2 className="section-title">{t('wu.progress.fluencyChart')}</h2>
          <MiniChart
            ariaLabel={t('wu.progress.fluencyChartA11y', { count: progress.charts.fluency.length })}
            labels={progress.charts.fluency.map((point) => point.date)}
            tone="primary"
            values={progress.charts.fluency.map((point) => point.value)}
          />
        </section>
      ) : null}
      {progress.charts.weeklyWords.some((week) => week.value > 0) ? (
        <section className="section">
          <h2 className="section-title">{t('wu.progress.weeklyWords')}</h2>
          <MiniChart
            ariaLabel={t('wu.progress.weeklyChartA11y')}
            labels={progress.charts.weeklyWords.map((week) => week.label)}
            tone="info"
            values={progress.charts.weeklyWords.map((week) => week.value)}
          />
        </section>
      ) : null}

      <section className="section">
        <h2 className="section-title">{t('wu.progress.strengths')}</h2>
        <div className="row-list">
          {progress.strengths.map((item, index) => (
            <ListRow
              talkitoIcon={index === 0 ? "check-stamp" : index === 1 ? "listening-bubble" : "growth-stairs"}
              key={item.title}
              meta={`${item.meta}${item.nativeLanguageCode && item.nativeLanguageCode !== accountNativeLanguageCode ? ` · ${t('practice.originalLanguage', { language: t(`language.${item.nativeLanguageCode}`) })}` : ''}`}
              title={item.title}
              tone={item.tone}
            />
          ))}
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">{t('wu.progress.weekFocus')}</h2>
        <div className="progress-focus-card">
          <div className="top-row">
            <TalkitoIcon name="target" size={24} />
            <Pill tone="primary">{t('wu.progress.recommended')}</Pill>
          </div>
          <div className="row-title mt-4">
            {progress.focus.title}
          </div>
          <p className="row-meta">{progress.focus.detail}</p>
          {'nativeLanguageCode' in progress.focus && progress.focus.nativeLanguageCode && progress.focus.nativeLanguageCode !== accountNativeLanguageCode ? <p className="row-meta">{t('practice.originalLanguage', { language: t(`language.${progress.focus.nativeLanguageCode}`) })}</p> : null}
          <FocusPracticeButton />
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">{t('wu.progress.recurringErrors')}</h2>
        <div className="row-list">
          {progress.errors.length > 0 ? (
            progress.errors.slice(0, 3).map((error) => (
              <div className="list-row progress-error-row" key={error.type}>
                <IconBubble talkitoIcon="alert-badge" tone="warning" />
                <div className="row-copy">
                  <div className="row-title">{formatErrorLabel(error.type, t)}</div>
                  <div className="row-meta">
                    {t('wu.progress.occurrences', { count: error.count })}
                    {error.example ? ` · “${error.example.original}” → “${error.example.corrected}”` : ""}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="row-meta">{t('wu.progress.noErrors')}</div>
          )}
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">{t('wu.progress.streak')}</h2>
        <div className="level-pills" aria-label={t('wu.progress.weekActivity')} role="list">
          {progress.activityDays.map((day) => (
            <Pill
              aria-label={`${formatActivityDate(day.date, locale)}: ${day.active ? t('wu.progress.completed') : t('wu.progress.none')}`}
              key={day.date}
              role="listitem"
              tone={day.active ? "primary" : "default"}
            >
              {day.label}
            </Pill>
          ))}
        </div>
      </section>
    </AppShell>
  );
}

function shortLevel(level: string) {
  return level.match(/[ABC][12]/)?.[0] ?? level.slice(0, 2).toUpperCase();
}

function longLevel(level: string) {
  return level.replace(/\s*\([ABC][12]\)/, "");
}

function formatActivityDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(value));
}

function formatErrorLabel(type: string, t: Awaited<ReturnType<typeof getServerUi>>['t']) {
  const labels: Record<string, string> = {
    grammar: t('wu.progress.grammar'),
    vocabulary: t('wu.progress.vocabulary'),
    pronunciation: t('wu.progress.pronunciation'),
    tense: t('wu.progress.tense'),
    preposition: t('wu.progress.preposition'),
    word_order: t('wu.progress.wordOrder'),
    naturalness: t('wu.progress.naturalness'),
    spelling: t('wu.progress.spelling')
  };
  return labels[type] ?? type;
}
