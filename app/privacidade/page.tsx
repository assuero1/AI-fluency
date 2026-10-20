import { getServerUi } from "@/components/server-ui";
import type { Metadata } from "next";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerUi();
  return { title: `${t('wu.privacy.0')} | Talkito` };
}

export default async function PrivacyPage() {
  const { t, locale } = await getServerUi();
  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: "40px 24px", lineHeight: 1.75 }}>
      <nav><Link href="/login">Talkito</Link></nav>
      <h1>{renderPolicyText(t("wu.privacy.0"), locale)}</h1>
      <p>{renderPolicyText(t("wu.privacy.1"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.2"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.3"), locale)}</h2>
      <ul>
        <li>{renderPolicyText(t("wu.privacy.4"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.5"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.6"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.7"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.8"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.9"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.10"), locale)}</li>
      </ul>

      <h2>{renderPolicyText(t("wu.privacy.11"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.12"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.13"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.14"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.15"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.16"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.17"), locale)}</h2>
      <ul>
        <li>{renderPolicyText(t("wu.privacy.18"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.19"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.20"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.21"), locale)}</li>
        <li>{renderPolicyText(t("wu.privacy.22"), locale)}</li>
      </ul>
      <p>{renderPolicyText(t("wu.privacy.23"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.24"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.25"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.26"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.27"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.28"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.29"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.30"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.31"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.32"), locale)}</p>
      <p>{renderPolicyText(t("wu.privacy.33"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.34"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.35"), locale)}</p>

      <h2>{renderPolicyText(t("wu.privacy.36"), locale)}</h2>
      <p>{renderPolicyText(t("wu.privacy.37"), locale)}</p>
    </main>
  );
}

function renderPolicyText(text: string, locale: string) {
  const googleLabel = locale === 'es-ES' ? 'Política de Datos de Usuario de los Servicios de API de Google' : locale === 'en-US' ? 'Google API Services User Data Policy' : 'Política de Dados do Usuário dos Serviços de API do Google';
  const deleteLabel = locale === 'es-ES' ? 'la página de eliminación de cuenta' : locale === 'en-US' ? 'the account deletion page' : 'a página de exclusão de conta';
  const links = new Map([[googleLabel, 'https://developers.google.com/terms/api-services-user-data-policy'], [deleteLabel, '/excluir-conta'], ['suero3d@gmail.com', 'mailto:suero3d@gmail.com']]);
  const tokens = [...links.keys()];
  const regex = new RegExp(`(${tokens.map(token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return text.split(regex).map((part, index) => links.has(part) ? <a key={index} href={links.get(part)}>{part}</a> : part);
}
