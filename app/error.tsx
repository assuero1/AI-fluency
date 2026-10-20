"use client";

import { useEffect } from "react";
import { RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useUiLanguage } from "@/components/LanguageProvider";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useUiLanguage();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <AppShell noNav section="neutral">
      <div className="app-error" role="alert">
        <h1 className="title">{t('wu.notice.loadFailed')}</h1>
        <p className="subtitle">{t('wu.notice.checkConnection')}</p>
        <button className="dark-button" onClick={reset} type="button">
          <RefreshCw aria-hidden="true" size={18} /> {t('common.retry')}
        </button>
      </div>
    </AppShell>
  );
}
