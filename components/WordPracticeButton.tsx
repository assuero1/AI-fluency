"use client";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Play } from "lucide-react";
import { SpiralSpinner } from "./SpiralSpinner";

type WordPracticeButtonProps = {
  wordId?: string;
  compact?: boolean;
};

export function WordPracticeButton({ wordId, compact = false }: WordPracticeButtonProps) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endpoint = wordId ? `/api/words/${wordId}/practice` : "/api/practice/weak-words";

  async function startPractice() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(endpoint, { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok || !data.redirectTo) throw new Error(data.error ?? t('wu.misc.reviewStartFailed'));
      router.push(data.redirectTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t('wu.misc.reviewStartFailed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={compact ? "practice-button-wrap compact" : "practice-button-wrap"}>
      <button className={compact ? "voice-icon-button" : "green-button full-button"} disabled={loading} onClick={startPractice} type="button">
        {loading ? (
          <SpiralSpinner label={t('wu.misc.loadingWordPractice')} size={compact ? 16 : 20} />
        ) : (
          <Play aria-hidden="true" size={compact ? 16 : 20} />
        )}
        {compact ? (
          <span className="sr-only">{t('wu.misc.practiceWord')}</span>
        ) : loading ? (
          t('wu.misc.loadingWordPractice')
        ) : (
          t('wu.misc.weakWords')
        )}
      </button>
      {error ? <p className="practice-error" role="alert">{error}</p> : null}
    </div>
  );
}
