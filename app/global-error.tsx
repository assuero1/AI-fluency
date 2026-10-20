"use client";

import { useEffect, useState } from "react";
import { interfaceLocaleFor, normalizeNativeLanguage, translateUi } from '@talkito/contracts';

export default function GlobalErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [locale, setLocale] = useState<'pt-BR' | 'es-ES' | 'en-US'>('pt-BR');
  useEffect(() => {
    console.error(error);
  }, [error]);
  useEffect(() => {
    const saved = document.cookie.split(';').map(value => value.trim()).find(value => value.startsWith('talkito-ui-language='))?.split('=')[1];
    setLocale(interfaceLocaleFor(normalizeNativeLanguage(saved ?? navigator.language)));
  }, []);

  return (
    <html lang={locale}>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f6f8f6", color: "#1c2b21" }}>
        <main
          role="alert"
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            padding: 24,
            textAlign: "center"
          }}
        >
          <h1 style={{ margin: 0, fontSize: 22 }}>{translateUi(locale, 'wu.notice.loadFailed')}</h1>
          <p style={{ margin: 0, fontSize: 15, color: "#4d5f53" }}>{translateUi(locale, 'wu.notice.checkConnection')}</p>
          <button
            onClick={reset}
            type="button"
            style={{
              marginTop: 8,
              padding: "12px 20px",
              border: 0,
              borderRadius: 999,
              background: "#217a38",
              color: "#ffffff",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer"
            }}
          >
            {translateUi(locale, 'common.retry')}
          </button>
        </main>
      </body>
    </html>
  );
}
