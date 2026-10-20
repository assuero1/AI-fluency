import type { Metadata } from "next";
import Link from "next/link";
import { getServerUi } from '@/components/server-ui';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerUi();
  return { title: t('wu.delete.title') };
}
export default async function DeleteAccountPage() {
  const { t } = await getServerUi();
  return <main style={{ maxWidth: 720, margin: "0 auto", padding: "40px 24px", lineHeight: 1.75 }}>
    <Link href="/login">Talkito</Link><h1>{t('wu.delete.title')}</h1>
    <p>{t('wu.delete.emailLead')} <a href="mailto:suero3d@gmail.com?subject=Exclus%C3%A3o%20de%20conta%20Talkito">suero3d@gmail.com</a> {t('wu.delete.emailSubject')}</p>
    <p>{t('wu.delete.instructions')}</p>
    <p>{t('wu.delete.scope')}</p>
    <p>{t('wu.delete.subscription')}</p>
    <p><Link href="/privacidade">{t('wu.delete.readPolicy')}</Link></p>
  </main>;
}
