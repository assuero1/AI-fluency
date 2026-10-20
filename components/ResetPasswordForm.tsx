"use client";

import { useUiLanguage } from "./LanguageProvider";
import { useActionState } from "react";
import { updatePassword, type AuthFormState } from "@/app/login/actions";
import { AuthMascot } from "@/components/AuthMascot";
import { SpiralSpinner } from "@/components/SpiralSpinner";

const initialState: AuthFormState = {};

export function ResetPasswordForm() {
  const { t } = useUiLanguage();
  const [state, formAction, pending] = useActionState(updatePassword, initialState);

  return (
    <>
      <header className="auth-hero">
        <AuthMascot bubble={t("auth.almostThere")} />
        <h1 className="auth-wordmark">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="auth-wordmark-img" src="/logo-talkito.png" alt="Talkito" width={900} height={230} loading="eager" />
        </h1>
        <p className="auth-tagline">{t("auth.choosePassword")}</p>
      </header>

      <div className="auth-card">
        <h2 className="auth-card-title">{t("auth.newPassword")}</h2>
        <form action={formAction} className="auth-form">
          <input
            name="password"
            type="password"
            required
            minLength={8}
            placeholder={t("auth.newPassword")}
            autoComplete="new-password"
            aria-label={t("auth.newPassword")}
            className="auth-input"
          />
          {state.error && (
            <p role="alert" className="auth-alert error">
              {state.errorKey ? t(state.errorKey) : state.error}
            </p>
          )}
          <button type="submit" disabled={pending} className="green-button full-button auth-submit">
            {pending ? <SpiralSpinner label={t("auth.saving")} size={20} /> : null}
            {pending ? t("auth.saving") : t("auth.savePassword")}
          </button>
        </form>
      </div>
    </>
  );
}
