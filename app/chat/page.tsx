import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { ChatConversation } from "@/components/ChatConversation";
import { EmptyState } from "@/components/EmptyState";
import { getConversationWithTutorStart } from "@/lib/learning/conversations";
import { getLearningGate } from "@/lib/learning/access";
import { redirect } from "next/navigation";
import { getServerUi } from "@/components/server-ui";

export const dynamic = "force-dynamic";

type ChatPageProps = {
  searchParams?: Promise<{
    conversationId?: string;
  }>;
};

export default async function ChatPage({ searchParams }: ChatPageProps) {
  const { t } = await getServerUi();
  const params = await searchParams;
  const gate = await getLearningGate();
  if (gate.gate === "login") redirect("/login");
  if (gate.gate === "onboarding") redirect("/onboarding");
  if (gate.gate === "connections") redirect("/settings/connections");
  const context = await getConversationWithTutorStart(params?.conversationId);

  if (!context) {
    return (
      <AppShell activeNav="chat" section="chat">
        <section className="section">
          <EmptyState
            talkitoIcon="listening-bubble"
            title={t('wu.chat.noActive')}
            description={t('wu.chat.noActiveHint')}
          >
            <Link className="green-button" href="/">
              {t('wu.summary.chooseTopic')}
            </Link>
          </EmptyState>
        </section>
      </AppShell>
    );
  }

  const isActiveTraining = context.conversation.fields.status === "active";

  return (
    <AppShell activeNav="chat" noNav={isActiveTraining} section="chat">
      <ChatConversation
        corrections={context.corrections}
        conversation={context.conversation}
        audioEnabled={true}
        speechLanguage={context.profile?.fields.language_code}
        messages={context.messages}
        transcriptEnabled={Boolean(context.profile?.fields.transcript_enabled)}
        topicTitle={context.topicTitle}
        readOnly={!isActiveTraining}
      />
    </AppShell>
  );
}
