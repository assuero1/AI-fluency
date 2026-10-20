import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { getServerUi } from "@/components/server-ui";

export default async function NotFoundPage() {
  const { t } = await getServerUi();
  return (
    <AppShell noNav section="neutral">
      <div className="app-error">
        <h1 className="title">{t('wu.notice.pageMissing')}</h1>
        <p className="subtitle">{t('wu.notice.pageMissingHint')}</p>
        <Link className="green-button" href="/">{t('common.homeBack')}</Link>
      </div>
    </AppShell>
  );
}
