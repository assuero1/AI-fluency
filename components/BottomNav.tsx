"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, Home, MessageCircle, Sparkles, UserRound } from "lucide-react";
import { useUiLanguage, useLearningFetch } from "./LanguageProvider";

export type NavKey = "inicio" | "chat" | "palavras" | "novas" | "calendario" | "perfil";

const items = [
  { key: "inicio" as const, label: "nav.home" as const, href: "/", Icon: Home },
  { key: "chat" as const, label: "nav.chat" as const, href: "/chat", Icon: MessageCircle },
  { key: "palavras" as const, label: "nav.words" as const, href: "/palavras", Icon: BookOpen },
  { key: "novas" as const, label: "nav.new" as const, href: "/palavras/novas", Icon: Sparkles },
  { key: "perfil" as const, label: "nav.profile" as const, href: "/perfil", Icon: UserRound }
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
      {items.map(({ key, label, href, Icon }) => (
        <Link
          aria-current={active === key ? "page" : undefined}
          className={active === key ? "nav-item active" : "nav-item"}
          href={href}
          key={key}
        >
          <Icon aria-hidden="true" />
          <span>{t(label)}</span>
          {key === "palavras" && queueBadge > 0 ? <span className="nav-badge" aria-label={t('nav.pendingCards', { count: queueBadge })}>{queueBadge > 9 ? "9+" : queueBadge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
