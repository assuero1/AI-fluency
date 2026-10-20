"use client";

import { interfaceLocaleFor, type NativeLanguageCode } from "@talkito/contracts";
import { useState } from "react";
import { Languages, Loader2, RotateCcw } from "lucide-react";
import { requestTranslation } from "@/lib/learning/translation-request";
import { useLearningFetch, useUiLanguage } from './LanguageProvider';

type TranslationStatus = "idle" | "loading" | "ready" | "error";

export function TranslationButton({ text, sourceLanguage, conversationId, messageId, originalNativeLanguage }: { text: string; sourceLanguage?: string; conversationId?: string; messageId?: string; originalNativeLanguage?: NativeLanguageCode }) {
  const { t, nativeLanguageCode: accountNative } = useUiLanguage();
  const nativeLanguageCode = originalNativeLanguage ?? accountNative;
  const locale = interfaceLocaleFor(nativeLanguageCode);
  const fetch = useLearningFetch();
  const [status, setStatus] = useState<TranslationStatus>("idle");
  const [translation, setTranslation] = useState("");
  const [expanded, setExpanded] = useState(false);

  async function toggleTranslation() {
    if (status === "loading") return;
    if (translation) {
      setExpanded((current) => !current);
      return;
    }

    setStatus("loading");
    try {
      const translatedText = await requestTranslation(text, sourceLanguage, { fetcher: fetch, conversationId, messageId });
      setTranslation(translatedText);
      setExpanded(true);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }

  const label = translation
    ? expanded ? t('wu.translate.hide') : t('wu.translate.show')
    : status === "loading" ? t('wu.translate.loading') : status === "error" ? t('wu.translate.retry') : t('wu.translate.action');

  return (
    <div className="translation-control">
      <button aria-busy={status === "loading"} aria-expanded={translation ? expanded : undefined} className="translate-button" disabled={status === "loading"} onClick={toggleTranslation} type="button">
        {status === "loading" ? (
          <Loader2 aria-hidden="true" className="animate-spin" size={16} />
        ) : status === "error" ? (
          <RotateCcw aria-hidden="true" size={16} />
        ) : (
          <Languages aria-hidden="true" size={16} />
        )}
        {label}
      </button>
      {expanded && translation ? (
        <p aria-live="polite" className="message-translation" lang={locale}>
          <span>{nativeLanguageCode === 'pt-BR' ? 'PT' : nativeLanguageCode.toUpperCase()}</span> {translation}
        </p>
      ) : null}
      {status === "error" ? <span aria-live="polite" className="sr-only">{t('wu.translate.failed')}</span> : null}
    </div>
  );
}
