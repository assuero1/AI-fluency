import { ReactNode } from "react";
import { KeyRound, Mic, Server, type LucideIcon } from "lucide-react";
import { AiModelSelect } from "@/components/AiModelSelect";
import { AppShell } from "@/components/AppShell";
import { BackButton } from "@/components/BackButton";
import { ConnectionTestButton } from "@/components/ConnectionTestButton";
import { IconBubble } from "@/components/IconBubble";
import { Pill } from "@/components/Pill";
import { ScreenHeader } from "@/components/ScreenHeader";
import { getConnectionStatus } from "@/lib/settings/status";

// Connection status depends on server-only environment variables. It must be
// evaluated for each request so a container restart or runtime secret update is
// reflected without baking stale status into the production build.
export const dynamic = "force-dynamic";

function ConnectionCard({
  title,
  meta,
  icon: Icon,
  tone,
  connected,
  lines,
  testEndpoint,
  children
}: {
  title: string;
  meta: string;
  icon: LucideIcon;
  tone: "primary" | "warning" | "info";
  connected: boolean;
  lines: Array<{ label: string; value: string }>;
  testEndpoint: string;
  children?: ReactNode;
}) {
  return (
    <div className="card">
      <div className="top-row">
        <div className="selector-item">
          <IconBubble Icon={Icon} tone={tone} />
          <div>
            <div className="row-title">{title}</div>
            <div className="row-meta">{meta}</div>
          </div>
        </div>
        <Pill tone={connected ? "primary" : "warning"}>{connected ? "Configurado" : "Configurar"}</Pill>
      </div>
      <div className="choice-list">
        {lines.map((line) => (
          <div className="settings-row" key={line.label}>
            <span>{line.label}</span>
            <span className="muted">{line.value}</span>
          </div>
        ))}
        {children}
        <ConnectionTestButton endpoint={testEndpoint} label={title} />
      </div>
    </div>
  );
}

export default async function ConnectionsPage() {
  const status = await getConnectionStatus();
  const ttsProvider = status.tts?.provider;
  const ttsStatusLabel = ttsProvider === "openrouter" ? "Voz — OpenRouter" : ttsProvider === "kokoro-vps"
    ? "Kokoro — VPS própria"
    : ttsProvider === "deepinfra-kokoro"
      ? "Kokoro — DeepInfra"
      : "Chatterbox — DeepInfra";
  const ttsMeta = ttsProvider === "openrouter" ? `OpenRouter (${status.tts?.model ?? "modelo não definido"})` : ttsProvider === "kokoro-vps"
    ? "VPS de voz (URL, API key e voz padrão)"
    : ttsProvider === "deepinfra-kokoro"
      ? `DeepInfra (${status.tts?.model ?? "modelo não definido"})`
      : `Chatterbox DeepInfra (${status.tts?.model ?? "chatterbox"})`;

  return (
    <AppShell activeNav="perfil" section="neutral">
      <BackButton href="/perfil" label="Voltar ao perfil" />
      <section className="section">
        <ScreenHeader title="Conexões" subtitle="As chaves ficam no servidor. O app mostra apenas status e máscaras." />
      </section>
      <section className="section choice-list">
        <ConnectionCard
          title="IA de conversa"
          meta="API, chave e modelo"
          icon={KeyRound}
          tone="primary"
          connected={status.ai.configured}
          lines={[
            { label: "API", value: status.ai.provider },
            { label: "API key", value: status.ai.apiKeyMasked ?? "não configurada" },
            { label: "Modelo", value: status.ai.chatModel ?? "não configurado" },
            { label: "Seleção do modelo", value: status.ai.modelSelection === "env" ? "Variáveis do servidor" : "Configurações do app" },
            ...(status.ai.openRouterRouting ? [
              { label: "Provedores preferidos", value: status.ai.openRouterRouting.order?.join(", ") ?? "Automático" },
              { label: "Provedores permitidos", value: status.ai.openRouterRouting.only?.join(", ") ?? "Todos disponíveis" },
              { label: "Fallback de provedor", value: status.ai.openRouterRouting.allow_fallbacks ? "Habilitado" : "Desabilitado" },
              { label: "Ordenação", value: status.ai.openRouterRouting.sort ?? "Ordem configurada/padrão" },
              { label: "Exigir parâmetros", value: status.ai.openRouterRouting.require_parameters ? "Sim" : "Não" }
            ] : [])
          ]}
          testEndpoint="/api/settings/test-ai"
        >
          <AiModelSelect
            aiConfigured={status.ai.configured}
            currentModel={status.ai.chatModel}
            modelSource={status.ai.modelSource}
            disabled={status.ai.modelSelection === "env"}
          />
        </ConnectionCard>
        <ConnectionCard
          title="Supabase"
          meta="URL e service role key"
          icon={Server}
          tone="info"
          connected={status.supabase.configured}
          lines={[
            { label: "URL", value: status.supabase.urlConfigured ? "configurada" : "não configurada" },
            { label: "Service role key", value: status.supabase.serviceRoleKeyMasked ?? "não configurada" }
          ]}
          testEndpoint="/api/settings/test-supabase"
        />
        <ConnectionCard
          title={ttsStatusLabel}
          meta={ttsMeta}
          icon={Mic}
          tone="warning"
          connected={status.tts?.configured ?? status.kokoro.configured}
          lines={[
            { label: "Provedor", value: ttsStatusLabel },
            { label: "API key", value: (status.tts?.apiKeyMasked ?? status.kokoro.apiKeyMasked) ?? "não configurada" },
            { label: "Voz", value: status.tts?.defaultVoice || status.kokoro.defaultVoice },
            { label: "Formato", value: status.tts?.outputFormat || status.kokoro.outputFormat },
            ...(ttsProvider === "deepinfra-kokoro" ? [
              { label: "Fallback OpenRouter", value: (status.tts?.providerDetails?.openrouterFallbackModel as string | undefined) || "Desabilitado" }
            ] : []),
            ...(ttsProvider === "openrouter" ? [
              { label: "Provedor de inferência", value: "Automático (OpenRouter)" },
              { label: "Modelos de fallback", value: (status.tts?.providerDetails?.fallbackModels as string[] | undefined)?.join(" → ") || "Desabilitado" },
              { label: "Fallback DeepInfra direta", value: status.tts?.providerDetails?.deepinfraFallback ? "Habilitado" : "Desabilitado" }
            ] : [])
          ]}
          testEndpoint="/api/settings/test-tts"
        />
      </section>
    </AppShell>
  );
}
