"use client";

import { WifiOff } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useUiLanguage } from "@/components/LanguageProvider";

export default function OfflinePage() {
  const { t } = useUiLanguage();
  return (
    <AppShell noNav section="neutral">
      <div className="app-error">
        <WifiOff aria-hidden="true" size={40} strokeWidth={2} />
        <h1 className="title">{t('wu.notice.offlineTitle')}</h1>
        <p className="subtitle">{t('wu.notice.reconnect')}</p>
        <button className="green-button" onClick={() => window.location.reload()} type="button">{t('common.retry')}</button>
      </div>
    </AppShell>
  );
}
