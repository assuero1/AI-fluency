import { getRequestUiLocale } from "@/lib/i18n/request";
import { translateUi } from "@talkito/contracts";
import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const locale = await getRequestUiLocale();
  return (
    <main className="auth-screen">
      <div aria-hidden="true" className="auth-blob auth-blob-tl" />
      <div aria-hidden="true" className="auth-blob auth-blob-br" />
      <div className="auth-inner">
        <LoginForm />
        <p className="auth-privacy-row">
          <Link className="auth-privacy-link" href="/privacidade">
            {translateUi(locale, "auth.privacy")}
          </Link>
        </p>
      </div>
    </main>
  );
}
