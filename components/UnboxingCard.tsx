"use client";

import type { KeyboardEvent } from "react";
import type { RarityMeta, WordRarity } from "@/lib/learning/word-rarity";
import { playSound } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";
import { burstConfetti } from "@/lib/client/confetti";
import { VoiceButton } from "./VoiceButton";
import { TalkitoIcon, type TalkitoIconName } from "./TalkitoIcon";
import { useUiLanguage } from './LanguageProvider';

const RARITY_ICON_MAP: Record<WordRarity, TalkitoIconName> = {
  essential: "badge-essential",
  native_expression: "badge-native",
  power_word: "badge-power"
};

type UnboxingCardProps = {
  word: { lemma: string; translation: string; partOfSpeech?: string };
  rarity: RarityMeta;
  index: number;
  flipped: boolean;
  onFlip: () => void;
  languageCode?: string;
};

export function UnboxingCard({
  word,
  rarity,
  index,
  flipped,
  onFlip,
  languageCode
}: UnboxingCardProps) {
  const { t } = useUiLanguage();
  function handleCardFlip() {
    if (flipped) return;
    onFlip();
    playSound("achievement");
    vibrate("tap");
    burstConfetti({ particles: 40 });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleCardFlip();
    }
  }

  return (
    <div className={`unboxing-card-wrapper${flipped ? " flipped" : ""}`}>
      <div className="unboxing-card-inner">
        {/* Frente selada */}
        <div
          aria-label={t('wu.misc.cardA11y', { index: String(index + 1) })}
          className="unboxing-card-front"
          onClick={handleCardFlip}
          onKeyDown={handleKeyDown}
          role="button"
          tabIndex={flipped ? -1 : 0}
        >
          <div className="unboxing-front-icon" aria-hidden="true">
            <TalkitoIcon name="sparkles" size={28} />
          </div>
          <span className="eyebrow">{t('wu.misc.cardLabel', { index: String(index + 1) })}</span>
          <strong className="row-title">{t('wu.misc.revealCard')}</strong>
          <span className="row-meta">{t('wu.misc.newCard')}</span>
        </div>

        {/* Verso revelado */}
        <div className="unboxing-card-back" aria-live="polite">
          <div className={rarity.badgeClass}>
            <TalkitoIcon name={RARITY_ICON_MAP[rarity.rarity]} size={16} />
            <span>{t(({ essential: 'wu.misc.rarityEssential', native_expression: 'wu.misc.rarityNative', power_word: 'wu.misc.rarityPower' } as const)[rarity.rarity])}</span>
          </div>
          <h3 className="unboxing-word-lemma">{word.lemma}</h3>
          <p className="unboxing-word-translation">{word.translation}</p>
          {languageCode ? (
            <VoiceButton
              compact
              languageCode={languageCode}
              label={t('wu.words.listen')}
              text={word.lemma}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
