"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useUiLanguage, useLearningFetch } from "./LanguageProvider";
import { TalkitoIcon, type TalkitoIconName } from "./TalkitoIcon";

export type NavKey = "inicio" | "chat" | "palavras" | "novas" | "calendario" | "perfil";

const items: ReadonlyArray<{
  key: Exclude<NavKey, "calendario">;
  label: "nav.home" | "nav.chat" | "nav.words" | "nav.new" | "nav.profile";
  href: string;
  icon: TalkitoIconName;
  accent: string;
}> = [
  { key: "inicio", label: "nav.home", href: "/", icon: "home", accent: "#58CC02" },
  { key: "chat", label: "nav.chat", href: "/chat", icon: "listening-bubble", accent: "#1CB0F6" },
  { key: "palavras", label: "nav.words", href: "/palavras", icon: "book-open", accent: "#B666FF" },
  { key: "novas", label: "nav.new", href: "/palavras/novas", icon: "sparkles", accent: "#B666FF" },
  { key: "perfil", label: "nav.profile", href: "/perfil", icon: "user-round", accent: "#57534E" }
];

export function BottomNav({ active }: { active?: NavKey }) {
  const { t, userId, nativeLanguageCode, languageSettingsVersion } = useUiLanguage();
  const fetch = useLearningFetch();
  const [queueBadge, setQueueBadge] = useState(0);

  useEffect(() => {
    const cacheKey = `ai-fluency:queue-count:${userId}:${nativeLanguageCode}:${languageSettingsVersion}`;
    // Cache curto no sessionStorage evita bater na API em toda troca de aba.
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as { value: number; at: number };
        if (Date.now() - parsed.at < 5 * 60_000) queueMicrotask(() => setQueueBadge(parsed.value));
      }
    } catch { /* cache inválido: segue para o fetch */ }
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
    <nav className="bottom-nav" aria-label={t('nav.main')}>
      {items.map(({ key, label, href, icon, accent }) => (
        <Link
          aria-current={active === key ? "page" : undefined}
          className={active === key ? "nav-item active" : "nav-item"}
          href={href}
          key={key}
          style={{ "--nav-accent": accent } as CSSProperties}
        >
          <TalkitoIcon name={icon} size={24} />
          <span>{t(label)}</span>
          {key === "palavras" && queueBadge > 0 ? <span className="nav-badge" aria-label={t('nav.pendingCards', { count: queueBadge })}>{queueBadge > 9 ? "9+" : queueBadge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
