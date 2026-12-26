"use client";
import { isTargetLanguageCode } from "@talkito/contracts";
import { useUiLanguage, useLearningFetch } from "./LanguageProvider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { MilestoneModal } from "./MilestoneModal";
import { HomeTodayCard } from "./HomeTodayCard";
import { DailyTrailCard } from "./DailyTrailCard";
import { IconBubble } from "./IconBubble";
import { ConversationSetupDialog, ConfirmedConversationStart, ConversationStartDraft } from "./ConversationSetupDialog";
import { ScreenHeader } from "./ScreenHeader";
import { TalkitoIcon } from "./TalkitoIcon";
import type { HomeSuggestion } from "@/lib/learning/home";

type HomeData = {
  user: {
    name: string;
  };
  profile: {
    languageCode: string;
    languageName: string;
    level: string;
  } | null;
  suggestions: HomeSuggestion[];
  feedback: {
    hasFeedback: boolean;
    correctionScore: number;
    recurringErrors: number;
    newWords: number;
    recentFocus: string;
  };
  practice: {
    streak: number;
    practicedToday: boolean;
    activityDays?: Array<{ label: string; date: string; active: boolean }>;
    milestoneToCelebrate?: number | null;
  };
  today?: {
    goalMinutes: number;
    minutesToday: number;
    percent: number;
    complete: boolean;
    weekConversations: number;
    weekConversationGoal: number;
    reviewQueueCount?: number;
    trail?: {
      newWordsDone: boolean;
      conversationDone: boolean;
      reviewDone: boolean;
    };
  };
  words: {
    totalUsed: number;
    availablePracticeWords?: number;
    weeklyNew: number;
    mostRecent: {
      displayText: string;
      totalUses: number;
      goal: number;
    } | null;
  };
};

export function HomeDashboard({ home }: { home: HomeData }) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [milestone, setMilestone] = useState<number | null>(home.practice.milestoneToCelebrate ?? null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startDraft, setStartDraft] = useState<ConversationStartDraft | null>(null);

  const profile = home.profile;
  const targetCode = isTargetLanguageCode(profile?.languageCode) ? profile.languageCode : "en";
  const languageName = t(`language.${targetCode}`);
  const languageCode = (profile?.languageCode ?? "en").slice(0, 2).toUpperCase();

  async function confirmConversationStart(input: ConfirmedConversationStart) {
    const actionKey = input.topicId ?? input.mode ?? input.title ?? "custom";
    setPendingAction(actionKey);
    setError(null);

    try {
      const response = await fetch("/api/conversations/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t("home.startFailed"));
      setStartDraft(null);
      router.push(data.redirectTo ?? "/chat");
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : t("home.startUnexpected"));
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <>
      <ScreenHeader
        title={
          home.user.name ? (
            <span className="inline-flex items-center gap-2">
              {t("home.greeting", { name: home.user.name })}
              <TalkitoIcon name="chameleon-standing" size={30} />
            </span>
          ) : (
            <span className="inline-flex items-center gap-2">
              {t("home.hello")}
              <TalkitoIcon name="chameleon-standing" size={30} />
            </span>
          )
        }
        subtitle={t("home.ready")}
        streak={home.practice.streak}
      />

      <div className="selector-bar">
        <Link
          aria-label={t("home.changeTarget", { language: languageName })}
          className="language-selector"
          href="/onboarding?mode=language"
          title={t("home.switchTarget")}
        >
          <span className="selector-item">
            <span className="flag">{languageCode}</span>
            <span className="language-selector-label">{languageName}</span>
            <ChevronDown aria-hidden="true" size={20} />
          </span>
        </Link>
        <div aria-hidden="true" className="selector-divider" />
        <div className="selector-item level-summary">
          <TalkitoIcon name="growth-stairs" size={24} />
          <span>{t("home.level", { level: profile?.level ?? "B1" })}</span>
        </div>
      </div>

      {error ? <div className="inline-error mt-4" role="alert">{error}</div> : null}

      <div className="home-desktop-grid">
        {home.today ? (
          <HomeTodayCard
            complete={home.today.complete}
            goalMinutes={home.today.goalMinutes}
            minutesToday={home.today.minutesToday}
            onStartPractice={() => setStartDraft({ mode: "free_conversation", title: t("home.freeConversation") })}
            percent={home.today.percent}
            practicedToday={home.practice.practicedToday}
            streak={home.practice.streak}
            weekConversationGoal={home.today.weekConversationGoal}
            weekConversations={home.today.weekConversations}
          />
        ) : null}

        <DailyTrailCard
          reviewQueueCount={home.today?.reviewQueueCount ?? 0}
          trail={home.today?.trail}
          onStartConversation={() => setStartDraft({ mode: "free_conversation", title: t("home.freeConversation") })}
        />
      </div>

      {home.feedback.hasFeedback && home.feedback.recentFocus ? (
        <section className="section">
          <Link className="list-row home-focus-strip" href="/calendario">
            <IconBubble talkitoIcon="calendar-desk" tone="warning" />
            <div className="row-copy">
              <div className="eyebrow">Último foco do calendário</div>
              <div className="row-title">{home.feedback.recentFocus}</div>
            </div>
            <ChevronRight aria-hidden="true" size={20} />
          </Link>
        </section>
      ) : null}

      {milestone ? (
        <MilestoneModal
          onAck={() => {
            setMilestone(null);
            void fetch("/api/streak/ack-milestone", { method: "POST" }).catch(() => undefined);
          }}
          streak={milestone}
        />
      ) : null}

      {startDraft ? (
        <ConversationSetupDialog
          availablePracticeWords={home.words.availablePracticeWords ?? 0}
          busy={Boolean(pendingAction)}
          draft={startDraft}
          onCancel={() => setStartDraft(null)}
          onConfirm={confirmConversationStart}
          suggestions={home.suggestions}
        />
      ) : null}
    </>
  );
}
