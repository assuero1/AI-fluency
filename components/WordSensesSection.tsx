import { getServerUi } from "./server-ui";
import type { WordSenseListItem } from "@/lib/learning/words";
import { AddSenseForm } from "./AddSenseForm";
import { Pill } from "./Pill";

type WordSensesSectionProps = {
  wordId: string;
  senses: WordSenseListItem[];
};

export async function WordSensesSection({ wordId, senses }: WordSensesSectionProps) {
  const { t } = await getServerUi();
  const reviewStateLabels = { new: t('wu.senses.new'), learning: t('wu.senses.learning'), review: t('wu.senses.review'), difficult: t('wu.senses.difficult'), suspended: t('wu.senses.suspended') } satisfies Record<WordSenseListItem['reviewState'], string>;
  return (
    <section className="section word-senses" aria-labelledby="word-senses-title">
      <div className="top-row">
        <h2 className="section-title" id="word-senses-title">{t('wu.words.senses')}</h2>
        <Pill>{t('wu.senses.count', { count: senses.length })}</Pill>
      </div>
      <ul className="word-senses-list">
        {senses.map((sense, index) => (
          <li className="word-sense-item" key={sense.id || `synthetic-${index}`}>
            <div className="top-row">
              <strong>{sense.translation}</strong>
              {sense.isPrimary ? <Pill tone="primary">{t('wu.words.primary')}</Pill> : null}
            </div>
            <div className="level-pills">
              <Pill tone={sense.needsReview ? "warning" : "default"}>{sense.needsReview ? t('wu.words.reviewNow') : reviewStateLabels[sense.reviewState]}</Pill>
            </div>
            <p className="row-meta">{t('wu.senses.uses', { count: sense.totalUses })} · {t('wu.senses.streak', { count: sense.reviewStreak })} · {t('wu.senses.lapses', { count: sense.lapseCount })}</p>
            {sense.exampleSentence ? <p className="row-meta">“{sense.exampleSentence}”</p> : null}
          </li>
        ))}
      </ul>
      <AddSenseForm wordId={wordId} />
    </section>
  );
}
