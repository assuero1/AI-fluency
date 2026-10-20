import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BackButton } from "@/components/BackButton";
import { CopyButton } from "@/components/CopyButton";
import { IconBubble } from "@/components/IconBubble";
import { MetricGrid } from "@/components/MetricGrid";
import { Pill } from "@/components/Pill";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { VoiceButton } from "@/components/VoiceButton";
import { WordPracticeButton } from "@/components/WordPracticeButton";
import { WordSensesSection } from "@/components/WordSensesSection";
import { getWordDetail, wordStrengthLabels } from "@/lib/learning/words";
import { getServerUi } from "@/components/server-ui";

export const dynamic = "force-dynamic";

type WordDetailPageProps = {
  params: Promise<{ wordId: string }>;
};

export default async function WordDetailPage({ params }: WordDetailPageProps) {
  const { t } = await getServerUi();
  const { wordId } = await params;
  const data = await getWordDetail(wordId);
  if (!data) notFound();

  const { word } = data;

  return (
    <AppShell activeNav="palavras" section="palavras">
      <BackButton href="/palavras" label={t('wu.words.back')} />

      <section className="word-detail-hero">
        <IconBubble talkitoIcon="book-open" tone={word.needsReview ? "warning" : "primary"} />
        <div className="row-copy">
          <h1 className="title">{word.displayText}</h1>
          <p className="subtitle">{word.translation}</p>
          <div className="level-pills">
            {word.partOfSpeech ? <Pill>{word.partOfSpeech}</Pill> : null}
            <Pill tone={word.needsReview ? "warning" : "primary"}>{word.needsReview ? t('wu.words.reviewNow') : t('wu.words.inPractice')}</Pill>
          </div>
          <p className="row-meta">{t('wu.words.mastery', { strength: wordStrengthLabels[word.strengthLevel], score: String(word.strengthScore) })}</p>
        </div>
      </section>

      <section className="section">
        <MetricGrid
          bordered
          metrics={[
            { value: String(word.totalUses), label: t('wu.common.uses') },
            { value: String(word.conversationCount), label: t('wu.common.conversations') },
            { value: String(word.correctionCount), label: t('wu.common.corrections') }
          ]}
        />
      </section>

      <div className="word-detail-actions">
        <VoiceButton languageCode={data.languageCode} text={word.displayText} label={t('wu.words.listen')} />
        <CopyButton label={t('wu.words.copy')} text={word.displayText} />
      </div>

      <WordSensesSection senses={data.senses} wordId={word.id} />

      <section className="section">
        <div className="practice-tip">
          <TalkitoIcon name="target" size={24} />
          <div>
            <div className="row-title">{t('wu.words.useInConversation', { word: word.displayText })}</div>
            <div className="row-meta">{t('wu.words.useHint')}</div>
          </div>
        </div>
      </section>
      <WordPracticeButton wordId={word.id} />
    </AppShell>
  );
}
