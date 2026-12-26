"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChatSetupPanel, type ConfirmedConversationStart } from "./ChatSetupPanel";
import { ScreenHeader } from "./ScreenHeader";
import { TalkitoIcon } from "./TalkitoIcon";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import type { HomeSuggestion } from "@/lib/learning/home";

type ChatStartPageClientProps = {
  availablePracticeWords: number;
  suggestions: HomeSuggestion[];
};

export function ChatStartPageClient({ availablePracticeWords, suggestions }: ChatStartPageClientProps) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm(input: ConfirmedConversationStart) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/conversations/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t("home.startFailed"));
      router.push(data.redirectTo ?? "/chat");
      router.refresh();
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : t("home.startUnexpected"));
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader
        title={
          <span className="inline-flex items-center gap-2">
            <TalkitoIcon name="listening-bubble" size={28} />
            {t("wu.setup.title")}
          </span>
        }
        subtitle={t("chat.subtitle")}
      />
      <section className="section">
        <div className="card chat-setup-card">
          <ChatSetupPanel
            availablePracticeWords={availablePracticeWords}
            busy={busy}
            onConfirm={handleConfirm}
            suggestions={suggestions}
          />
          {error ? <div className="inline-error mt-4" role="alert">{error}</div> : null}
        </div>
      </section>
    </>
  );
}
