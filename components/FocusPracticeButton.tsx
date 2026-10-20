"use client";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { SpiralSpinner } from "./SpiralSpinner";

export function FocusPracticeButton() {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/progress/focus-practice", { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok || !data.redirectTo) throw new Error(data.error ?? t('wu.misc.focusFailed'));
      router.push(data.redirectTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t('wu.misc.focusFailed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="focus-practice-wrap">
      <button className="green-button full-button" disabled={loading} onClick={start} type="button">
        {loading ? <SpiralSpinner label={t('wu.misc.loadingFocus')} size={20} /> : <ArrowRight aria-hidden="true" size={20} />}
        {loading ? t('wu.misc.loadingFocus') : t('wu.misc.focusAction')}
      </button>
      {error ? <p className="practice-error" role="alert">{error}</p> : null}
    </div>
  );
}
