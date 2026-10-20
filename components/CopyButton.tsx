"use client";

import { useEffect, useRef, useState } from "react";
import { useUiLanguage } from "./LanguageProvider";
import { Check, Copy } from "lucide-react";

export function CopyButton({ label, text, compact = false }: { label: string; text: string; compact?: boolean }) {
  const { t } = useUiLanguage();
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const resetTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (resetTimer.current) window.clearTimeout(resetTimer.current);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("error");
    }

    if (resetTimer.current) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setStatus("idle"), 2200);
  }

  const accessibleLabel = status === "copied" ? t("wu.copy.copied") : status === "error" ? t("wu.copy.failed") : label;

  return (
    <button
      aria-label={accessibleLabel}
      className={compact ? "copy-button compact" : "copy-button"}
      onClick={copy}
      title={accessibleLabel}
      type="button"
    >
      {status === "copied" ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
      {!compact ? <span aria-live="polite">{status === "copied" ? t("wu.copy.copied") : status === "error" ? t("common.retry") : t("wu.copy.action")}</span> : null}
      {compact ? <span aria-live="polite" className="sr-only">{accessibleLabel}</span> : null}
    </button>
  );
}
