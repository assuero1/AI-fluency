import { getRequestUiLocale } from "@/lib/i18n/request";
import { translateUi } from "@talkito/contracts";
import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const locale = await getRequestUiLocale();
  return (
    <main className="auth-screen">
      <div className="auth-inner">
        <LoginForm />
        <p style={{ textAlign: "center", marginTop: 20 }}><Link href="/privacidade">{translateUi(locale, "auth.privacy")}</Link></p>
      </div>
    </main>
  );
}
