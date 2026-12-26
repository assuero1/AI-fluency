import Link from "next/link";
import { after } from "next/server";
import { AppShell } from "@/components/AppShell";
import { ConversationSummaryView, type SummaryAssessmentState, type SummaryPracticedWord } from "@/components/ConversationSummaryView";
import { IconBubble } from "@/components/IconBubble";
import { getServerUi } from "@/components/server-ui";
import { LearningStateError } from "@/lib/learning/access";
import { getConversation } from "@/lib/learning/conversations";
import { assessmentNeedsWork, getFastCompletionSummary, processFastCompletion } from "@/lib/learning/fast-completion";
import { getConversationSummary } from "@/lib/learning/feedback";
import { getSessionUser } from "@/lib/learning/profile";

export const dynamic = "force-dynamic";

type SummaryPageProps = {
  searchParams?: Promise<{
    conversationId?: string;
  }>;
};

export default async function SummaryPage({ searchParams }: SummaryPageProps) {
  const { t } = await getServerUi();
  const params = await searchParams;
  const conversationId = params?.conversationId;

  if (!conversationId) {
    return <SummaryUnavailable message={t("wu.summary.noConversation")} />;
  }

  let context: Awaited<ReturnType<typeof getConversation>>;
  try {
    context = await getConversation(conversationId);
  } catch (error) {
    if (error instanceof LearningStateError && (error.status === 404 || error.status === 409)) {
      return <SummaryUnavailable message={error.message} />;
    }
    throw error;
  }

  if (!context || context.conversation.fields.status !== "completed") {
    return <SummaryUnavailable message="Esta conversa ainda não foi finalizada." />;
  }

  const user = await getSessionUser();
  const learnerName = user.fields.Name?.trim() || user.fields.name?.trim() || t("wu.profile.yourName");
  const durationMinutes = Math.max(1, Math.round(Number(context.conversation.fields.duration_seconds) / 60));

  let initialAssessment: SummaryAssessmentState;
  let practicedWords: SummaryPracticedWord[] = [];

  if (context.conversation.fields.completion_review) {
    const fast = await getFastCompletionSummary(context);
    if (assessmentNeedsWork(fast.conversation.fields.completion_review) || fast.conversation.fields.completion_effects_pending) {
      after(() => processFastCompletion(conversationId).catch(() => undefined));
    }
    initialAssessment = {
      status: fast.assessment.status,
      canRetry: fast.assessment.canRetry,
      result: fast.assessment.result ?? null
    };
    practicedWords = fast.words.slice(0, 10).map((word) => ({
      id: word.id,
      title: word.fields.display_text || word.fields.lemma,
      meta: word.fields.translation || ""
    }));
  } else {
    let legacy: Awaited<ReturnType<typeof getConversationSummary>>;
    try {
      legacy = await getConversationSummary(conversationId, context);
    } catch (error) {
      if (error instanceof LearningStateError && (error.status === 404 || error.status === 409)) {
        return <SummaryUnavailable message={error.message} />;
      }
      throw error;
    }
    const feedback = legacy.dailyFeedback;
    initialAssessment = {
      status: "ready",
      canRetry: false,
      result: {
        correction_score: Number(feedback.fields.correction_score ?? 0),
        fluency_score: Number(feedback.fields.fluency_score ?? 0),
        strengths: feedback.fields.strengths || "",
        weaknesses: feedback.fields.weaknesses || "",
        recommended_focus: feedback.fields.recommended_focus || "",
        recurring_errors: [],
        suggested_topics: []
      }
    };
    practicedWords = legacy.words.slice(0, 5).map((word) => ({
      id: word.id,
      title: word.fields.display_text || word.fields.lemma,
      meta: word.fields.translation || ""
    }));
  }

  return (
    <AppShell activeNav="chat" section="chat">
      <ConversationSummaryView
        conversationId={conversationId}
        correctionsCount={context.corrections.length}
        durationMinutes={durationMinutes}
        initialAssessment={initialAssessment}
        learnerName={learnerName}
        practicedWords={practicedWords}
        topicTitle={context.topicTitle}
      />
    </AppShell>
  );
}

async function SummaryUnavailable({ message }: { message: string }) {
  const { t } = await getServerUi();
  return (
    <AppShell activeNav="chat" section="chat">
      <section className="section empty-state summary-unavailable">
        <IconBubble talkitoIcon="alert-badge" tone="info" />
        <h1 className="title">{t("wu.summary.unavailable")}</h1>
        <p className="row-meta">{message}</p>
        <div className="choice-list summary-unavailable-actions">
          <Link className="green-button full-button" href="/">
            {t("wu.summary.chooseTopic")}
          </Link>
          <Link className="outline-button full-button" href="/chat">
            {t("wu.summary.backChat")}
          </Link>
        </div>
      </section>
    </AppShell>
  );
}
