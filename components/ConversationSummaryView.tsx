"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ChatAssessmentState, ShortChatAssessment } from "@talkito/contracts";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import { IconBubble } from "./IconBubble";
import { ListRow } from "./ListRow";
import { MetricGrid } from "./MetricGrid";
import { ResumoConfetti } from "./ResumoConfetti";
import { ResumoPracticeCta } from "./ResumoPracticeCta";
import { ScreenHeader } from "./ScreenHeader";
import { SpiralSpinner } from "./SpiralSpinner";

export type SummaryAssessmentState = {
  status: ChatAssessmentState["status"];
  canRetry: boolean;
  result: ShortChatAssessment | null;
};

export type SummaryPracticedWord = {
  id: string;
  title: string;
  meta: string;
};

type ConversationSummaryViewProps = {
  conversationId: string;
  learnerName: string;
  topicTitle: string;
  durationMinutes: number;
  correctionsCount: number;
  initialAssessment: SummaryAssessmentState;
  practicedWords: SummaryPracticedWord[];
};

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 25;

export function ConversationSummaryView({
  conversationId,
  learnerName,
  topicTitle,
  durationMinutes,
  correctionsCount,
  initialAssessment,
  practicedWords
}: ConversationSummaryViewProps) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const [assessment, setAssessment] = useState<SummaryAssessmentState>(initialAssessment);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const isPending = assessment.status === "pending" || assessment.status === "processing";

  useEffect(() => {
    if (!isPending) return;
    let cancelled = false;
    let attempts = 0;
    let timerId: number | undefined;

    const poll = async () => {
      if (cancelled || attempts >= MAX_POLL_ATTEMPTS) return;
      attempts += 1;
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/summary?completionMode=fast-v1`, {
          cache: "no-store"
        });
        const data = (await response.json().catch(() => null)) as { ok?: boolean; assessment?: SummaryAssessmentState } | null;
        if (!cancelled && response.ok && data?.ok && data.assessment) {
          setAssessment(data.assessment);
          if (data.assessment.status === "ready" || data.assessment.status === "unavailable") return;
        }
      } catch {
        // Polling resiliente: tenta novamente no próximo ciclo.
      }
      if (!cancelled && attempts < MAX_POLL_ATTEMPTS) {
        timerId = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    };

    timerId = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [conversationId, fetch, isPending]);

  async function retryAssessment() {
    setRetrying(true);
    setRetryError(null);
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/assessment`, {
        method: "POST"
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; assessment?: SummaryAssessmentState } | null;
      if (!response.ok || !data?.ok) throw new Error(data?.error ?? "Não foi possível gerar o feedback agora.");
      if (data.assessment) {
        setAssessment(data.assessment);
      } else {
        setAssessment((prev) => ({ ...prev, status: "pending" }));
      }
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : "Não foi possível gerar o feedback agora.");
    } finally {
      setRetrying(false);
    }
  }

  const result = assessment.result;
  const metrics = [
    {
      value: result ? `${result.correction_score}/10` : isPending ? "…" : "—",
      label: t("wu.summary.appliedCorrections"),
      talkitoIcon: "check-stamp" as const,
      tone: "primary" as const
    },
    {
      value: result ? `${result.fluency_score}/10` : isPending ? "…" : "—",
      label: "Fluência",
      talkitoIcon: "listening-bubble" as const,
      tone: "info" as const
    },
    {
      value: String(correctionsCount),
      label: t("wu.summary.recurringErrors"),
      talkitoIcon: "clock-timer" as const,
      tone: "warning" as const
    }
  ];

  return (
    <>
      <ResumoConfetti />
      <ScreenHeader title={t("wu.summary.finished")} subtitle={t("wu.summary.savedToCalendar", { duration: String(durationMinutes) })} />

      <section className="section">
        <div className="celebration-hero pop-in">
          <IconBubble talkitoIcon="check-stamp" tone="primary" />
          <div className="row-copy">
            <div className="row-title">{t("wu.summary.wellDone", { name: learnerName })}</div>
            <div className="row-meta">{topicTitle}</div>
          </div>
        </div>
      </section>

      <section className="section">
        <MetricGrid metrics={metrics} />
      </section>

      <section className="section">
        <h2 className="section-title">{t("wu.summary.todayFeedback")}</h2>
        {isPending ? (
          <div className="soft-card" role="status" aria-live="polite">
            <div className="inline-flex items-center gap-2">
              <SpiralSpinner label="Preparando seu feedback..." size={20} />
              <strong>Preparando o feedback da conversa...</strong>
            </div>
            <p className="row-meta mt-2">
              Analisando sua conversa completa para gerar o resumo e salvar no calendário.
            </p>
          </div>
        ) : result ? (
          <div className="soft-card">
            <p className="card-copy"><strong>Ponto forte:</strong> {result.strengths}</p>
            {result.weaknesses ? (
              <p className="card-copy mt-3"><strong>Principal ajuste:</strong> {result.weaknesses}</p>
            ) : null}
            <p className="card-copy mt-3"><strong>Próximo treino:</strong> {result.recommended_focus}</p>
          </div>
        ) : (
          <div className="soft-card">
            <p className="card-copy">O feedback desta conversa não pôde ser gerado automaticamente.</p>
            {retryError ? <p className="inline-error mt-2" role="alert">{retryError}</p> : null}
            {assessment.canRetry ? (
              <button
                className="outline-button mt-3"
                disabled={retrying}
                onClick={() => void retryAssessment()}
                type="button"
              >
                {retrying ? <SpiralSpinner label="Gerando feedback..." size={16} /> : null}
                {retrying ? "Gerando feedback..." : "Tentar gerar feedback novamente"}
              </button>
            ) : null}
          </div>
        )}
      </section>

      {practicedWords.length > 0 ? (
        <>
          <section className="section">
            <h2 className="section-title">Palavras praticadas na conversa</h2>
            <div className="row-list">
              {practicedWords.map((word) => (
                <ListRow
                  key={word.id}
                  title={word.title}
                  meta={word.meta}
                  talkitoIcon="listening-bubble"
                  tone="primary"
                />
              ))}
            </div>
          </section>
          <section className="section">
            <ResumoPracticeCta wordIds={practicedWords.map((word) => word.id)} />
          </section>
        </>
      ) : null}

      <div className="choice-list">
        <Link className="green-button full-button" href="/">
          Nova conversa
        </Link>
        <Link className="outline-button full-button" href="/calendario">
          {t("wu.summary.viewCalendar")}
        </Link>
      </div>
    </>
  );
}
