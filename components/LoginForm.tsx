"use client";

import { useUiLanguage } from "@/components/LanguageProvider";
import { useActionState, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { login, requestPasswordReset, signup, type AuthFormState } from "@/app/login/actions";
import { AuthMascot } from "@/components/AuthMascot";
import { SpiralSpinner } from "@/components/SpiralSpinner";

type Mode = "login" | "signup" | "reset";

const initialState: AuthFormState = {};

export function LoginForm() {
  const { t } = useUiLanguage();
  const [mode, setMode] = useState<Mode>("login");
  const [showPassword, setShowPassword] = useState(false);
  const action = mode === "login" ? login : mode === "signup" ? signup : requestPasswordReset;
  const [state, formAction, pending] = useActionState(action, initialState);
  const hero = { login: { bubble: t("auth.welcomeBack"), tagline: t("auth.readyToday") }, signup: { bubble: t("auth.letsLearn"), tagline: t("auth.startJourney") }, reset: { bubble: t("auth.noPanic"), tagline: t("auth.helpReturn") } }[mode];

  return (
    <>
      <header className="auth-hero">
        <AuthMascot bubble={hero.bubble} />
        <h1 className="auth-wordmark">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="auth-wordmark-img" src="/logo-talkito.png" alt="Talkito" width={900} height={230} loading="eager" />
        </h1>
        <p className="auth-tagline">{hero.tagline}</p>
      </header>

      <div className="auth-card">
        {mode !== "reset" ? (
          <div className="auth-tabs" role="tablist" aria-label={t("auth.tabs")}>
            <button
              type="button"
              role="tab"
              id="auth-tab-login"
              aria-controls="auth-panel"
              className={`auth-tab${mode === "login" ? " active" : ""}`}
              aria-selected={mode === "login"}
              onClick={() => setMode("login")}
            >
              {t("auth.login")}
            </button>
            <button
              type="button"
              role="tab"
              id="auth-tab-signup"
              aria-controls="auth-panel"
              className={`auth-tab${mode === "signup" ? " active" : ""}`}
              aria-selected={mode === "signup"}
              onClick={() => setMode("signup")}
            >
              {t("auth.signup")}
            </button>
          </div>
        ) : (
          <h2 className="auth-card-title">{t("auth.reset")}</h2>
        )}

        <form action={formAction} className="auth-form" id="auth-panel" role="tabpanel" aria-labelledby={mode === "signup" ? "auth-tab-signup" : "auth-tab-login"}>
          {mode === "signup" && (
            <input
              name="name"
              placeholder={t("auth.yourName")}
              autoComplete="name"
              aria-label={t("auth.yourName")}
              className="auth-input"
            />
          )}
          <input
            name="email"
            type="email"
            required
            placeholder={t("auth.email")}
            autoComplete="email"
            aria-label={t("auth.email")}
            className="auth-input"
          />
          {mode !== "reset" && (
            <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
              <input
                name="password"
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                placeholder={t("auth.password")}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                aria-label={t("auth.password")}
                className="auth-input"
                style={{ width: "100%", paddingRight: "48px" }}
              />
              <button
                type="button"
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                onClick={() => setShowPassword((prev) => !prev)}
                style={{
                  position: "absolute",
                  right: "6px",
                  minWidth: "40px",
                  minHeight: "40px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: "inherit",
                  opacity: 0.7
                }}
              >
                {showPassword ? <EyeOff aria-hidden="true" size={20} /> : <Eye aria-hidden="true" size={20} />}
              </button>
            </div>
          )}

          {state.error && (
            <p role="alert" className="auth-alert error">
              {state.errorKey ? t(state.errorKey) : state.error}
            </p>
          )}
          {state.success && (
            <p role="status" className="auth-alert success">
              {state.successKey ? t(state.successKey) : state.success}
            </p>
          )}

          <button type="submit" disabled={pending} className="green-button full-button auth-submit">
            {pending ? <SpiralSpinner label={t("auth.wait")} size={20} /> : null}
            {pending ? t("auth.wait") : mode === "login" ? t("auth.login") : mode === "signup" ? t("auth.signup") : t("auth.sendLink")}
          </button>
        </form>

        <div className="auth-links">
          {mode === "reset" ? (
            <button type="button" onClick={() => setMode("login")} className="auth-link" style={{ minHeight: "44px", display: "inline-flex", alignItems: "center" }}>
              {t("auth.backLogin")}
            </button>
          ) : (
            <button type="button" onClick={() => setMode("reset")} className="auth-link" style={{ minHeight: "44px", display: "inline-flex", alignItems: "center" }}>
              {t("auth.forgot")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
