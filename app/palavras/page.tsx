import { getServerUi } from "@/components/server-ui";
import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { EmptyState } from "@/components/EmptyState";
import { IconBubble } from "@/components/IconBubble";
import { ScreenHeader } from "@/components/ScreenHeader";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { VoiceButton } from "@/components/VoiceButton";
import { getWordsData, normalizeWordFilter, wordFilters, wordStrengthLabels } from "@/lib/learning/words";

export const dynamic = "force-dynamic";

type WordsPageProps = {
  searchParams?: Promise<{
    filter?: string;
    q?: string;
    page?: string;
  }>;
};

export default async function WordsPage({ searchParams }: WordsPageProps) {
  const { t } = await getServerUi();
  const params = await searchParams;
  const filter = normalizeWordFilter(params?.filter);
  const data = await getWordsData(filter, params?.q ?? "", Number(params?.page ?? "1"));

  return (
    <AppShell activeNav="palavras" section="palavras">
      <ScreenHeader title={t('wu.words.title')} subtitle={t('wu.words.saved', { count: data.summary.totalWords })} />
      <Link className="flashcard-entry" href="/palavras/treino">
        <div className="flashcard-entry-icon"><TalkitoIcon name="brain" size={34} /></div><div className="row-copy"><div className="eyebrow"><TalkitoIcon name="sparkles" size={16} /> {t('wu.words.smartReview')}</div><div className="row-title">{t('wu.words.cards')}</div><div className="row-meta">{data.dailyQueue && data.dailyQueue.dueCount + data.dailyQueue.newCount > 0 ? t('wu.words.todayQueue', { due: String(data.dailyQueue.dueCount), new: String(data.dailyQueue.newCount) }) : t('wu.words.queueHint')}</div></div><ChevronRight aria-hidden="true" size={20} />
      </Link>
      <section className="section">
        <div className="words-compact-stats">
          <div className="words-stat-item">
            <strong>{data.summary.totalWords}</strong>
            <span>No banco</span>
          </div>
          <div className="words-stat-item">
            <strong className="text-accent">{data.summary.toReview}</strong>
            <span>{t('wu.words.toReview')}</span>
          </div>
          <div className="words-stat-item">
            <strong>{data.summary.strongWords}</strong>
            <span>Dominadas</span>
          </div>
        </div>
      </section>

      <form className="word-search-form" action="/palavras" role="search">
        <Search aria-hidden="true" size={20} />
        <input aria-label={t('wu.words.search')} maxLength={80} name="q" defaultValue={data.query} placeholder={t('wu.words.search')} />
        <input name="filter" type="hidden" value={filter} />
        <button type="submit">{t('wu.words.searchAction')}</button>
      </form>

      <nav className="level-pills" aria-label={t('wu.words.filters')}>
        {wordFilters.map((item) => (
          <Link
            className={item === filter ? "pill primary" : "pill"}
            aria-current={item === filter ? "page" : undefined}
            href={buildWordsHref(item, data.query)}
            key={item}
          >
            {t(({ all: 'wu.words.filterAll', recent: 'wu.words.filterRecent', review: 'wu.words.filterReview', corrected: 'wu.words.filterCorrected' } as const)[item])}
          </Link>
        ))}
      </nav>

      <section className="section row-list">
        {data.words.length > 0 ? (
          data.words.map((word) => (
            <div className="list-row word-row" key={word.id}>
              <IconBubble talkitoIcon="book-open" tone={word.needsReview ? "warning" : "primary"} />
              <Link className="row-copy word-row-link" href={`/palavras/${word.id}`}>
                <div className="row-title">
                  {word.displayText} <span className="word-use-count">+{word.totalUses}</span> <span className={`word-strength ${word.strengthLevel}`}>{wordStrengthLabels[word.strengthLevel]}</span>
                </div>
                <div className="row-meta">{word.translation}</div>
                <div className="word-row-foot">
                  {word.needsReview ? t('wu.words.reviewNow') : formatLastUsed(word.lastUsedAt, t)}
                  {word.correctionCount > 0 ? ` · ${t('wu.words.corrections', { count: word.correctionCount })}` : ""}
                </div>
              </Link>
              <VoiceButton languageCode={data.languageCode} text={word.displayText} label={t('wu.words.listen')} compact />
            </div>
          ))
        ) : (
          <EmptyState
            talkitoIcon="book-open"
            title={t('wu.words.noResults')}
            description={t('wu.words.noResultsHint')}
          />
        )}
      </section>
      {data.totalPages > 1 ? (
        <nav aria-label={t('wu.words.pagination')} className="pagination-row">
          {data.page > 1 ? (
            <Link className="outline-button" href={buildWordsHref(filter, data.query, data.page - 1)}>{t('wu.words.previous')}</Link>
          ) : <span />}
          <span className="row-meta">{t('wu.words.page', { page: String(data.page), total: String(data.totalPages) })}</span>
          {data.page < data.totalPages ? (
            <Link className="outline-button" href={buildWordsHref(filter, data.query, data.page + 1)}>{t('wu.words.next')}</Link>
          ) : <span />}
        </nav>
      ) : null}
    </AppShell>
  );
}

function buildWordsHref(filter: string, query: string, page?: number) {
  const params = new URLSearchParams({ filter });
  if (query) params.set("q", query);
  if (page && page > 1) params.set("page", String(page));
  return `/palavras?${params.toString()}`;
}

function formatLastUsed(value: string, t: Awaited<ReturnType<typeof getServerUi>>['t']) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return t('wu.words.recentUse');
  const days = Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
  if (days === 0) return t('wu.words.usedToday');
  if (days === 1) return t('wu.words.usedYesterday');
  return t('wu.words.usedDaysAgo', { count: days });
}
