import { createChatCompletion } from "@/lib/ai/client";
import { getHomeData, HomeSuggestion, TopicFields } from "./home";
import { assertPracticeReady } from "./access";
import type { NativeLanguageCode } from "@talkito/contracts";
import { getRequestLanguageContext, pedagogicalLanguageName, assertNewLanguageContentCapability } from "./language-context";

type AiTopicSuggestion = {
  title?: string;
  reason?: string;
  difficulty?: string;
  focus?: string;
};

export async function createTopic(input: {
  title: string;
  source?: string;
  reason?: string;
  difficulty?: string;
  relatedFeedbackId?: string;
  relatedWords?: string;
}) {
  const { client, user, profile } = await assertPracticeReady();
  const context = await getRequestLanguageContext(user.fields, profile.fields);
  assertNewLanguageContentCapability(context, user.fields);
  const title = input.title.trim() || topicFallbackText(context.nativeLanguageCode).title;
  const now = new Date().toISOString();

  const topic = await client.createRecord<TopicFields>("topics", {
    Name: title,
    user_id: user.id,
    language_profile_id: profile.id,
    title,
    native_language_code: context.nativeLanguageCode,
    source: input.source ?? "user_custom",
    reason: input.reason ?? "",
    related_feedback_id: input.relatedFeedbackId ?? "",
    related_words: input.relatedWords ?? "",
    difficulty: normalizeDifficulty(input.difficulty ?? profile.fields.level) ?? "B1",
    created_at: now
  });

  await client.createEvent(user.id, "topic_created", {
    topic_id: topic.id,
    title,
    source: input.source ?? "user_custom"
  });

  return { user, profile, topic };
}

export async function suggestTopic() {
  const { user, profile: languageProfile } = await assertPracticeReady();
  const context = await getRequestLanguageContext(user.fields, languageProfile.fields);
  assertNewLanguageContentCapability(context, user.fields);
  const home = await getHomeData();
  const profile = home.profile;

  const prompt = [
    `Idioma alvo: ${profile?.languageName ?? "Inglês"}`,
    `Nível: ${profile?.level ?? "Intermediário (B1)"}`,
    `Objetivo: ${profile?.learningGoal ?? "Falar com naturalidade"}`,
    `Foco recente: ${home.profile?.calendarMemoryEnabled === false ? "Não use memória do calendário; priorize o objetivo atual." : home.feedback.recentFocus}`,
    `Palavra recente: ${home.words.mostRecent?.displayText ?? "Nenhuma palavra registrada ainda."}`,
    "Sugira 1 tema de conversa útil para a próxima sessão.",
    `Escreva title, reason e focus somente em ${pedagogicalLanguageName(context.nativeLanguageCode)}.`,
    "Responda somente JSON válido com: title, reason, difficulty, focus."
  ].join("\n");

  const ai = await createChatCompletion(
    [
      {
        role: "system",
        content:
          "Você é um designer pedagógico de um app de aprendizado de línguas. Sugira temas curtos, práticos e acionáveis."
      },
      { role: "user", content: prompt }
    ],
    { temperature: 0.5, maxTokens: 320 }
  );

  const parsed = parseAiTopic(ai.content);
  const fallback = topicFallbackText(context.nativeLanguageCode);
  const title = parsed.title?.trim() || fallback.title;
  const reason = parsed.reason?.trim() || parsed.focus?.trim() || fallback.reason;

  const created = await createTopic({
    title,
    source: "ai_suggestion",
    reason,
    difficulty: normalizeDifficulty(parsed.difficulty ?? profile?.level) ?? "B1"
  });

  return {
    topic: created.topic,
    suggestion: {
      id: created.topic.id,
      title,
      meta: reason,
      badge: fallback.badge,
      tone: "primary",
      source: "ai_suggestion",
      reason
    } satisfies HomeSuggestion,
    ai: {
      provider: ai.provider,
      model: ai.model,
      tokensUsed: ai.tokensUsed
    }
  };
}

function parseAiTopic(content: string): AiTopicSuggestion {
  const cleaned = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as AiTopicSuggestion;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function topicFallbackText(nativeLanguageCode: NativeLanguageCode) {
  return {
    'pt-BR': { title: "Conversa livre", reason: "Sugerido pela IA com base no seu perfil e histórico recente.", badge: "Recomendado" },
    es: { title: "Conversación libre", reason: "Sugerido por la IA según tu perfil y tu historial reciente.", badge: "Recomendado" },
    en: { title: "Free conversation", reason: "Suggested by AI based on your profile and recent history.", badge: "Recommended" },
  }[nativeLanguageCode];
}

function normalizeDifficulty(value: string | undefined) {
  const match = value?.toUpperCase().match(/[ABC][12]/);
  return match?.[0];
}
