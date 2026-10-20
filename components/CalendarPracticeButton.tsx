"use client";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { SpiralSpinner } from "./SpiralSpinner";

type CalendarPracticeButtonProps = {
  date: string;
  compact?: boolean;
};

type CalendarTopicButtonProps = {
  title: string;
  reason: string;
};

export function CalendarPracticeButton({ date, compact = false }: CalendarPracticeButtonProps) {
  const { t } = useUiLanguage();
  return <PracticeRequestButton endpoint={`/api/daily-feedback/${date}/practice`} label={t('wu.misc.practiceFocus')} compact={compact} />;
}

export function CalendarTopicButton({ title, reason }: CalendarTopicButtonProps) {
  const { t } = useUiLanguage();
  return (
    <PracticeRequestButton
      body={{ title, reason, source: "calendar_based", mode: "calendar_focus" }}
      endpoint="/api/conversations/start"
      label={t('wu.misc.practice')}
      compact
    />
  );
}

function PracticeRequestButton({
  endpoint,
  label,
  compact = false,
  body
}: {
  endpoint: string;
  label: string;
  compact?: boolean;
  body?: Record<string, string>;
}) {
  const fetch = useLearningFetch();
  const { t } = useUiLanguage();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok || !data.redirectTo) throw new Error(data.error ?? t('wu.misc.practiceFailed'));
      router.push(data.redirectTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t('wu.misc.practiceFailed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={compact ? "calendar-practice-wrap compact" : "calendar-practice-wrap"}>
      <button className={compact ? "outline-button" : "green-button full-button"} disabled={loading} onClick={start} type="button">
        {loading ? (
          <SpiralSpinner label={t('wu.misc.loadingPractice')} size={compact ? 16 : 20} />
        ) : compact ? null : (
          <ArrowRight aria-hidden="true" size={20} />
        )}
        {loading ? t('common.loading') : label}
      </button>
      {error ? <p className="practice-error" role="alert">{error}</p> : null}
    </div>
  );
}
