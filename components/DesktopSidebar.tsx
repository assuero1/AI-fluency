"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import { TalkitoIcon, type TalkitoIconName } from "./TalkitoIcon";
import type { NavKey } from "./BottomNav";

const SIDEBAR_ITEMS: ReadonlyArray<{
  key: Exclude<NavKey, "calendario">;
  label: "nav.home" | "nav.chat" | "nav.words" | "nav.new" | "nav.profile";
  href: string;
  icon: TalkitoIconName;
  accent: string;
  lip: string;
}> = [
  { key: "inicio", label: "nav.home", href: "/", icon: "home", accent: "#58CC02", lip: "#46A302" },
  { key: "chat", label: "nav.chat", href: "/chat", icon: "listening-bubble", accent: "#1CB0F6", lip: "#0284C7" },
  { key: "palavras", label: "nav.words", href: "/palavras", icon: "book-open", accent: "#B666FF", lip: "#7E22CE" },
  { key: "novas", label: "nav.new", href: "/palavras/novas", icon: "sparkles", accent: "#B666FF", lip: "#7E22CE" },
  { key: "perfil", label: "nav.profile", href: "/perfil", icon: "user-round", accent: "#57534E", lip: "#44403C" }
];

export function DesktopSidebar({ active, streak }: { active?: NavKey; streak?: number }) {
  const { t, userId, nativeLanguageCode, languageSettingsVersion } = useUiLanguage();
  const fetch = useLearningFetch();
  const [queueBadge, setQueueBadge] = useState(0);
  const [cachedStreak, setCachedStreak] = useState<number | undefined>(streak);

  useEffect(() => {
    const streakKey = `ai-fluency:streak:${userId}`;
    try {
      if (typeof streak === "number") {
        sessionStorage.setItem(streakKey, String(streak));
        queueMicrotask(() => setCachedStreak(streak));
      } else {
        const stored = sessionStorage.getItem(streakKey);
        if (stored !== null && Number.isFinite(Number(stored))) {
          queueMicrotask(() => setCachedStreak(Number(stored)));
        }
      }
    } catch { /* ignore storage restrictions */ }
  }, [streak, userId]);

  const displayStreak = typeof streak === "number" ? streak : cachedStreak;

  useEffect(() => {
    const cacheKey = `ai-fluency:queue-count:${userId}:${nativeLanguageCode}:${languageSettingsVersion}`;
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as { value: number; at: number };
        if (Date.now() - parsed.at < 5 * 60_000) queueMicrotask(() => setQueueBadge(parsed.value));
      }
    } catch { /* fallback to fetch */ }
    const controller = new AbortController();
    void fetch("/api/practice/queue-count", { signal: controller.signal })
      .then((response) => response.json() as Promise<{ ok?: boolean; dueCount?: number; newCount?: number }>)
      .then((data) => {
        if (!data.ok) return;
        const value = (data.dueCount ?? 0) + (data.newCount ?? 0);
        setQueueBadge(value);
        sessionStorage.setItem(cacheKey, JSON.stringify({ value, at: Date.now() }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [fetch, userId, nativeLanguageCode, languageSettingsVersion]);

  return (
    <aside className="desktop-sidebar" aria-label="Menu lateral">
      <div className="desktop-sidebar-top">
        <Link className="desktop-brand" href="/">
          <span className="desktop-brand-badge" aria-hidden="true">
            <TalkitoIcon name="chameleon-standing" size={30} />
          </span>
          <span className="desktop-brand-copy">
            <span className="desktop-brand-name">Talkito</span>
            <span className="desktop-brand-sub">Idiomas com IA</span>
          </span>
        </Link>

        {typeof displayStreak === "number" ? (
          <div className="desktop-streak-card">
            <span className="desktop-streak-icon" aria-hidden="true">
              <TalkitoIcon name="streak-flame" size={26} />
            </span>
            <div>
              <div className="desktop-streak-count">
                {displayStreak} {displayStreak === 1 ? "dia" : "dias"}
              </div>
              <div className="desktop-streak-label">Ofensiva ativa</div>
            </div>
          </div>
        ) : null}

        <nav className="desktop-nav" aria-label={t("nav.main")}>
          {SIDEBAR_ITEMS.map(({ key, label, href, icon, accent, lip }) => {
            const isActive = active === key;
            return (
              <Link
                aria-current={isActive ? "page" : undefined}
                className={isActive ? "desktop-nav-item active" : "desktop-nav-item"}
                href={href}
                key={key}
                style={
                  {
                    "--nav-accent": accent,
                    "--btn-lip": lip
                  } as CSSProperties
                }
              >
                <TalkitoIcon name={icon} size={24} />
                <span className="desktop-nav-label">{t(label)}</span>
                {key === "palavras" && queueBadge > 0 ? (
                  <span className="desktop-nav-badge" aria-label={t("nav.pendingCards", { count: queueBadge })}>
                    {queueBadge > 9 ? "9+" : queueBadge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="desktop-sidebar-footer">
        <Link className={active === "calendario" ? "desktop-footer-link active" : "desktop-footer-link"} href="/calendario">
          <TalkitoIcon name="calendar-desk" size={22} />
          <span>{t("wu.profile.calendar")}</span>
        </Link>
        <Link className="desktop-footer-link" href="/progresso">
          <TalkitoIcon name="growth-stairs" size={22} />
          <span>Progresso</span>
        </Link>
      </div>
    </aside>
  );
}
