"use client";
import { isTargetLanguageCode } from "@talkito/contracts";
import { useUiLanguage, useLearningFetch } from "./LanguageProvider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, PenLine } from "lucide-react";
import { MilestoneModal } from "./MilestoneModal";
import { HomeTodayCard } from "./HomeTodayCard";
import { DailyTrailCard } from "./DailyTrailCard";
import { PushOptInCard } from "./PushOptInCard";
import { QuestList } from "./QuestList";
import { IconBubble } from "./IconBubble";
import { ConversationSetupDialog, ConfirmedConversationStart, ConversationStartDraft } from "./ConversationSetupDialog";
import { EmptyState } from "./EmptyState";
import { SpiralSpinner } from "./SpiralSpinner";
import { MetricGrid } from "./MetricGrid";
import { Pill } from "./Pill";
import { ScreenHeader } from "./ScreenHeader";
import { SectionHeader } from "./SectionHeader";
import { TalkitoIcon, type TalkitoIconName } from "./TalkitoIcon";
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
    trail?: {
      newWordsDone: boolean;
      conversationDone: boolean;
      reviewDone: boolean;
    };
  };
  quests?: Array<{ key: string; title: string; target: number; progress: number; complete: boolean }>;
  completedConversations?: number;
  words: {
    totalUsed: number;
    weeklyNew: number;
    mostRecent: {
      displayText: string;
      totalUses: number;
      goal: number;
    } | null;
  };
};

const suggestionTalkitoIcons: TalkitoIconName[] = [
  "travel-suitcase",
  "listening-bubble",
  "remote-laptop"
];

export function HomeDashboard({ home }: { home: HomeData }) {
  const { t, nativeLanguageCode } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [milestone, setMilestone] = useState<number | null>(home.practice.milestoneToCelebrate ?? null);
  const [topic, setTopic] = useState("");
  const [suggestions, setSuggestions] = useState(home.suggestions);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startDraft, setStartDraft] = useState<ConversationStartDraft | null>(null);

  const profile = home.profile;
  const targetCode = isTargetLanguageCode(profile?.languageCode) ? profile.languageCode : 'en';
  const languageName = t(`language.${targetCode}`);
  const languageCode = (profile?.languageCode ?? "en").slice(0, 2).toUpperCase();
  const totalWords = home.words.totalUsed || 0;

  const feedbackMetrics = [
    {
      value: home.feedback.hasFeedback ? `${home.feedback.correctionScore}/10` : "—",
      label: t("home.corrections"),
      foot: home.feedback.hasFeedback ? t("home.lastFeedback") : t("home.completeConversation"),
      talkitoIcon: "growth-stairs" as const,
      tone: "primary" as const
    },
    {
      value: String(home.feedback.recurringErrors),
      label: t("home.recurringErrors"),
      foot: home.feedback.hasFeedback ? t("home.summaryDetails") : t("home.withPractice"),
      talkitoIcon: "alert-badge" as const,
      tone: "warning" as const
    },
    {
      value: home.feedback.hasFeedback ? `+${home.feedback.newWords}` : "—",
      label: t("home.newWordsMetric"),
      foot: home.feedback.hasFeedback ? t("home.lastFeedback") : t("home.withPractice"),
      talkitoIcon: "sparkles" as const,
      tone: "info" as const
    }
  ];

  async function suggestTopic() {
    setPendingAction("suggest");
    setError(null);

    try {
      const response = await fetch("/api/topics/suggest", { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; error?: string; suggestion?: HomeSuggestion };
      if (!response.ok || !data.ok || !data.suggestion) throw new Error(data.error ?? t("home.suggestFailed"));
      setSuggestions((current) => [data.suggestion!, ...current.filter((item) => item.title !== data.suggestion!.title)].slice(0, 3));
      setTopic(data.suggestion.title);
    } catch (suggestError) {
      setError(suggestError instanceof Error ? suggestError.message : t("home.suggestUnexpected"));
    } finally {
      setPendingAction(null);
    }
  }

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
              {t('home.greeting', { name: home.user.name })}
              <TalkitoIcon name="chameleon-standing" size={26} />
            </span>
          ) : (
            <span className="inline-flex items-center gap-2">
              {t("home.hello")}
              <TalkitoIcon name="chameleon-standing" size={26} />
            </span>
          )
        }
        subtitle={t("home.ready")}
        streak={home.practice.streak}
      />

      <div className="selector-bar">
        <Link
          aria-label={t('home.changeTarget', { language: languageName })}
          className="language-selector"
          href="/onboarding?mode=language"
          title={t('home.switchTarget')}
        >
          <span className="selector-item">
            <span className="flag">{languageCode}</span>
            <span className="language-selector-label">{languageName}</span>
            <ChevronDown aria-hidden="true" size={20} />
          </span>
        </Link>
        <div aria-hidden="true" className="selector-divider" />
        <div className="selector-item level-summary">
          <TalkitoIcon name="growth-stairs" size={20} />
          <span>{t('home.level', { level: profile?.level ?? 'B1' })}</span>
        </div>
      </div>

      <div className="divider" />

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
        trail={home.today?.trail}
        onStartConversation={() => setStartDraft({ mode: "free_conversation", title: t("home.freeConversation") })}
      />

      <QuestList quests={home.quests ?? []} />

      {(home.completedConversations ?? 0) >= 2 ? <PushOptInCard show /> : null}

      <section className="section">
        <h2 className="section-title">{t("home.whichTopic")}</h2>
        <div className="topic-card">
          <label className="topic-placeholder">
            <input
              aria-label={t("home.practiceTopic")}
              onChange={(event) => setTopic(event.target.value)}
              placeholder={t("home.topicExample")}
              value={topic}
            />
            <PenLine aria-hidden="true" size={18} />
          </label>
          <div className="topic-card-footer">
            <button className="outline-button" disabled={pendingAction === "suggest"} onClick={suggestTopic} type="button">
              {pendingAction === "suggest" ? <SpiralSpinner label={t("home.thinkingTopic")} size={16} /> : <TalkitoIcon name="sparkles" size={18} />}
              {pendingAction === "suggest" ? t("home.thinking") : t("home.suggestTopic")}
            </button>
            <button
              className="green-button"
              disabled={!topic.trim() || Boolean(pendingAction)}
              onClick={() => setStartDraft({ title: topic, mode: "custom_topic", source: "user_custom" })}
              type="button"
            >
              {t("home.startTopic")}
            </button>
          </div>
        </div>
        {error ? <div className="inline-error" role="alert">{error}</div> : null}
      </section>

      <section className="section">
        <SectionHeader actionHref="/calendario" actionLabel={t('home.viewCalendar')} title={t("home.suggestions")} />
        <div className="row-list">
          {suggestions.length ? suggestions.map((item, index) => {
            const iconName = suggestionTalkitoIcons[index % suggestionTalkitoIcons.length];
            return (
              <div className="list-row" key={`${item.id ?? item.title}-${index}`}>
                <IconBubble talkitoIcon={iconName} tone={item.tone} />
                <div className="row-copy">
                  <div className="row-title">
                    {item.title} <Pill tone={item.tone}>{item.badge}</Pill>
                  </div>
                  <div className="row-meta">{item.meta}</div>
                  {item.nativeLanguageCode && item.nativeLanguageCode !== nativeLanguageCode ? <div className="row-meta">{t('practice.originalLanguage', { language: t(`language.${item.nativeLanguageCode}`) })}</div> : null}
                </div>
                <button
                  className="outline-button"
                  disabled={Boolean(pendingAction)}
                  onClick={() =>
                    setStartDraft({
                      topicId: item.id,
                      title: item.title,
                      mode: item.source === "calendar_based" ? "calendar_focus" : item.source === "weak_words" ? "review_words" : "suggested_topic",
                      source: item.source,
                      reason: item.reason
                    })
                  }
                  type="button"
                >
                  {t('home.start')}
                </button>
              </div>
            );
          }) : (
            <EmptyState
              talkitoIcon="listening-bubble"
              title={t("home.noSuggestions")}
              description={t("home.createTopics")}
            />
          )}
        </div>
        <button className="link-action plain-button mt-4" onClick={suggestTopic} type="button">
          {t('home.moreTopics')} <TalkitoIcon name="sparkles" size={16} />
        </button>
      </section>

      <section className="section">
        <SectionHeader actionHref="/progresso" actionLabel={t("home.viewAll")} title={t("home.recentFeedback")} />
        <MetricGrid metrics={feedbackMetrics} />
      </section>

      <div className="divider" />

      <section className="section">
        <SectionHeader actionHref="/palavras" actionLabel={t("home.viewAll")} title={t("home.yourWords")} />
        <div className="word-summary mt-4">
          <div>
            <div className="word-big">{totalWords}</div>
            <div className="row-meta">{t("home.wordsUsed")}</div>
            <div className="metric-foot">↑{t('home.weekGrowth', { count: home.words.weeklyNew })}</div>
          </div>
          <div>
            <div className="row-meta">{t("home.mostRecent")}</div>
            <div className="row-title text-accent">{home.words.mostRecent?.displayText || t('wu.home.noWords')}</div>
            <div className="row-meta">
              {home.words.mostRecent ? t('home.wordRecentUses', { count: home.words.mostRecent.totalUses }) : t("home.chatWordsAppear")}
            </div>
          </div>
        </div>
      </section>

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
          busy={Boolean(pendingAction)}
          draft={startDraft}
          onCancel={() => setStartDraft(null)}
          onConfirm={confirmConversationStart}
        />
      ) : null}
    </>
  );
}
