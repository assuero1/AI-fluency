import { CHAT_CORRECTION_GUIDANCE, needsCorrectionQuoteRepair, needsSilentCorrectionReview, currentCorrectionSource, correctionRepairInstruction, discardedCorrectionCandidates, correctionReviewSystem, groundCorrectionReview } from './correction-recovery';
import { isNewConversationVocabularyPolicy, HUNT_WORDS_ONLY, type NewConversationVocabularyPolicy } from './conversation-vocabulary-policy';
import { resolveCorrectionExplanation, correctionExplanationNeedsTranslation } from './correction-explanation';
import { containsInlineCorrection, withoutInlineCorrection } from './inline-correction';
import { translateText } from './translation';
import type { NativeLanguageCode } from "@talkito/contracts";
import { readSessionLanguageSnapshot, pedagogicalLanguageName } from "./language-context";
import { assertNewLanguageContentCapability } from './language-context';
import { getLanguageRequest, resolveLanguageContext, sessionCreationFields, assertRequestSessionCompatibility } from './language-context';
import { createChatCompletion } from "@/lib/ai/client";
import { currentMessageCorrections } from './correction-scope';
import { getAiConfig } from "@/lib/ai/config";
import { getTeableClient, TeableClient, TeableRecord, TeableRequestError } from "@/lib/supabase/client";
import { TeableTableKey } from "@/lib/supabase/tables";
import { createTopic } from "./topics";
import { assertPracticeReady, LearningStateError } from "./access";
import { isMutableConversationStatus, selectScopedConversation } from "./conversation-state";
import { getActiveLanguageProfile, getSessionUser, LanguageProfileFields } from "./profile";
import { formatTutorContext, getTutorContext, TutorContext } from "./tutor-context";
import { warmCaptionedMessage } from "@/lib/kokoro/cache";
import { ConversationQuickAction, getConversationQuickActionPrompt } from "./quick-actions";
import { withoutChatEmoji, withoutMessageEmoji } from "./chat-text";
import {
  InteractionMode,
  isInteractionMode,
  isPracticeChannel,
  isValidClientRequestId,
  MAX_USER_MESSAGE_LENGTH,
  MessageChannel,
  normalizeStoredInteractionMode
} from "./chat-contracts";
import {
  detectHuntWordsInMessage,
  parseHuntWords,
  selectHuntWords,
  type HuntWord
} from "./word-hunting";

export type ConversationFields = {
  native_language_code?: import('@talkito/contracts').NativeLanguageCode;
  target_language_code?: import('@talkito/contracts').TargetLanguageCode;
  content_contract_version?: 1 | 2;
  expected_language_settings_version?: number;
  Name?: string;
  user_id: string;
  language_profile_id: string;
  topic_id: string;
  mode: string;
  interaction_mode?: InteractionMode;
  target_user_message_count?: number;
  status: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  ai_model_used: string;
  summary: string;
  completion_effects_pending?: boolean;
  completion_review?: import('@talkito/contracts').ChatAssessmentState | null;
  hunt_words?: HuntWord[] | string;
};

export type MessageFields = {
  Name?: string;
  user_id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  text: string;
  audio_url: string;
  transcript_text: string;
  language_detected: string;
  tokens_used: number;
  client_request_id?: string;
  channel?: MessageChannel;
  created_at: string;
};

export type CorrectionFields = {
  Name?: string;
  user_id: string;
  conversation_id: string;
  message_id: string;
  original_text: string;
  corrected_text: string;
  error_type: string;
  explanation: string;
  severity: string;
  should_interrupt: boolean;
  created_at: string;
};

export type WordFields = {
  translation_locale?: import('@talkito/contracts').NativeLanguageCode;
  Name?: string;
  user_id: string;
  language_profile_id: string;
  lemma: string;
  canonical_key?: string;
  display_text: string;
  forms_json?: string;
  translation: string;
  part_of_speech: string;
  familiarity_score: number;
  total_uses: number;
  last_used_at: string;
  first_used_at: string;
  review_due_at: string;
  review_interval_days?: number;
  review_ease?: number;
  review_streak?: number;
  lapse_count?: number;
  last_reviewed_at?: string;
  last_rating?: "forgot" | "hard" | "good" | "easy";
  average_response_time_ms?: number;
  review_state?: "new" | "learning" | "review" | "difficult" | "suspended";
  review_version?: string;
  learning_step?: number;
  implicit_review_at?: string;
  leech_flagged_at?: string;
};

export type WordSenseFields = {
  translation_locale?: import('@talkito/contracts').NativeLanguageCode;
  Name?: string;
  user_id: string;
  word_id: string;
  sense_key?: string;
  translation: string;
  part_of_speech?: string;
  example_sentence?: string;
  source?: "chat" | "manual" | "backfill" | "session";
  is_primary?: boolean;
  sense_order?: number;
  total_uses?: number;
  review_due_at?: string;
  review_interval_days?: number;
  review_ease?: number;
  review_streak?: number;
  lapse_count?: number;
  learning_step?: number;
  last_reviewed_at?: string;
  last_rating?: "forgot" | "hard" | "good" | "easy";
  average_response_time_ms?: number;
  review_state?: "new" | "learning" | "review" | "difficult" | "suspended";
  review_version?: string;
  leech_flagged_at?: string;
  created_at?: string;
};

export type WordOccurrenceFields = {
  Name?: string;
  user_id: string;
  word_id: string;
  occurrence_key?: string;
  conversation_id: string;
  message_id: string;
  used_text: string;
  sentence_context: string;
  was_correct: boolean;
  created_at: string;
};

export type WordUsageSummaryFields = {
  Name?: string;
  user_id: string;
  usage_key: string;
  word_id: string;
  conversation_id: string;
  forms_json: string;
  observed_count: number;
  correct_use_count: number;
  correction_count: number;
  first_used_at: string;
  last_used_at: string;
};

type LearningAnalysis = {
  assistant_reply?: string;
  corrections?: Array<{
    original?: string;
    corrected?: string;
    error_type?: string;
    explanation?: string;
    severity?: string;
    should_interrupt?: boolean;
  }>;
  words?: Array<{
    display_text?: string;
    lemma?: string;
    translation?: string;
    part_of_speech?: string;
    context?: string;
    was_correct?: boolean;
  }>;
};

type LearningCorrection = NonNullable<LearningAnalysis["corrections"]>[number];
type LearningWord = NonNullable<LearningAnalysis["words"]>[number];

// Analytics event writes are fire-and-forget: they start immediately, never
// block the user-visible response, and failures are swallowed. Route handlers
// await flushConversationEventWrites() via after() so serverless does not
// freeze in-flight writes before they complete.
const pendingEventWrites = new Set<Promise<void>>();

function trackConversationEvent(
  client: TeableClient,
  userId: string | undefined,
  eventName: string,
  payload: Record<string, unknown>
) {
  const write = client.createEvent(userId, eventName, payload).then(
    () => undefined,
    () => undefined
  );
  pendingEventWrites.add(write);
  void write.finally(() => pendingEventWrites.delete(write));
}

export async function flushConversationEventWrites() {
  await Promise.all(Array.from(pendingEventWrites));
}

export function validateConversationConfiguration(input: {
  interactionMode?: unknown;
  targetUserMessageCount?: unknown;
}) {
  const interactionMode = input.interactionMode === undefined ? "conversation" : input.interactionMode;
  if (!isInteractionMode(interactionMode)) {
    throw new LearningStateError("Escolha conversa ou simulação.", 422);
  }

  const rawTarget = input.targetUserMessageCount ?? 0;
  if (typeof rawTarget !== "number" || !Number.isInteger(rawTarget) || rawTarget < 0 || rawTarget > 50) {
    throw new LearningStateError("A meta deve ser um número inteiro entre 1 e 50, ou ficar desativada.", 422);
  }
  return { interactionMode, targetUserMessageCount: rawTarget };
}

export async function startConversation(input: {
  topicId?: string;
  title?: string;
  mode?: string;
  source?: string;
  reason?: string;
  interactionMode?: unknown;
  targetUserMessageCount?: unknown;
  huntWordIds?: string[] | string;
  huntWordCount?: unknown;
  vocabularyModel?: unknown;
  vocabularyPolicy?: unknown;
}) {
  const { client, user, profile } = await assertPracticeReady();
  const languageRequest = await getLanguageRequest();
  const languageContext = resolveLanguageContext(languageRequest, user.fields, profile.fields);
  assertNewLanguageContentCapability(languageContext, user.fields);
  const languageSnapshotFields = sessionCreationFields(languageContext, languageRequest.headers.get('X-Talkito-Learning-Contract') === '2' ? 2 : 1);
  const ai = await getAiConfig();
  const now = new Date().toISOString();
  const configuration = validateConversationConfiguration(input);

  let topicId = input.topicId ?? "";
  let topicTitle = input.title?.trim() || "Conversa livre";

  if (topicId) {
    const topics = await client.listRecordsWhereAll<{ title?: string; Name?: string; user_id?: string; language_profile_id?: string }>("topics", [
      { field: "id", value: topicId },
      { field: "user_id", value: user.id },
      { field: "language_profile_id", value: profile.id }
    ], { limit: 1 });
    const topic = topics.find(
      (record) =>
        record.id === topicId &&
        record.fields.user_id === user.id &&
        record.fields.language_profile_id === profile.id
    );
    if (!topic) throw new LearningStateError("O tema selecionado não pertence ao seu perfil.", 404);
    topicTitle = topic.fields.title ?? topic.fields.Name ?? topicTitle;
  }

  if (!topicId && input.mode !== "free_conversation") {
    const created = await createTopic({
      title: topicTitle,
      source: input.source ?? "user_custom",
      reason: input.reason ?? ""
    });
    topicId = created.topic.id;
    topicTitle = created.topic.fields.title;
  }

  const specificHuntWordIds = typeof input.huntWordIds === "string"
    ? input.huntWordIds.split(",").map((s) => s.trim()).filter(Boolean)
    : Array.isArray(input.huntWordIds)
    ? input.huntWordIds.filter((id): id is string => typeof id === "string")
    : undefined;

  const huntWordCount = normalizeHuntWordCount(input.huntWordCount);

  const selectedHuntWords = await selectHuntWords(client, user.id, profile.id, {
    specificWordIds: specificHuntWordIds,
    count: huntWordCount,
    nativeLanguageCode: languageContext.nativeLanguageCode,
    unusedOnly: !specificHuntWordIds?.length
  });
  const effectiveVocabularyPolicy: NewConversationVocabularyPolicy = isNewConversationVocabularyPolicy(input.vocabularyPolicy)
    ? input.vocabularyPolicy
    : HUNT_WORDS_ONLY;
  const effectiveVocabularyModel = input.vocabularyModel === "surface-v1" || effectiveVocabularyPolicy === HUNT_WORDS_ONLY ? ("surface-v1" as const) : undefined;
  const huntWords = effectiveVocabularyModel === "surface-v1" ? selectedHuntWords.map(word => ({ ...word, forms: [] })) : selectedHuntWords;
  if (huntWordCount > 0 && huntWords.length !== huntWordCount) {
    throw new LearningStateError("A quantidade de palavras disponíveis mudou. Atualize e tente novamente.", 409);
  }

  const conversation = await client.createRecord<ConversationFields & { _vocabulary_model?: "surface-v1"; _vocabulary_policy?: NewConversationVocabularyPolicy }>("conversations", {
    ...languageSnapshotFields,
    ...(effectiveVocabularyModel ? { _vocabulary_model: effectiveVocabularyModel } : {}),
    _vocabulary_policy: effectiveVocabularyPolicy,
    Name: topicTitle,
    user_id: user.id,
    language_profile_id: profile.id,
    topic_id: topicId,
    mode: input.mode ?? (topicId ? "custom_topic" : "free_conversation"),
    interaction_mode: configuration.interactionMode,
    target_user_message_count: configuration.targetUserMessageCount,
    status: "active",
    started_at: now,
    ended_at: "",
    duration_seconds: 0,
    ai_model_used: ai.chatModel ?? "",
    summary: "",
    hunt_words: JSON.stringify(huntWords)
  });

  await client.createRecord("practiceSessions", {
    ...languageSnapshotFields,
    Name: topicTitle,
    user_id: user.id,
    language_profile_id: profile.id,
    conversation_id: conversation.id,
    type: "conversation",
    focus: topicTitle,
    configuration_json: JSON.stringify({
      interactionMode: configuration.interactionMode,
      targetUserMessageCount: configuration.targetUserMessageCount,
      huntWordCount: huntWords.length,
      ...(effectiveVocabularyModel ? { vocabularyModel: effectiveVocabularyModel } : {}),
      vocabularyPolicy: effectiveVocabularyPolicy
    }),
    created_at: now
  });

  trackConversationEvent(client, user.id, "conversation_started", {
    conversation_id: conversation.id,
    topic_id: topicId,
    mode: conversation.fields.mode,
    title: topicTitle,
    interactionMode: configuration.interactionMode,
    targetUserMessageCount: configuration.targetUserMessageCount,
    huntWordCount: huntWords.length
  });

  return {
    conversation,
    huntWords: parseHuntWords(conversation.fields.hunt_words),
    redirectTo: `/chat?conversationId=${encodeURIComponent(conversation.id)}`
  };
}

function normalizeHuntWordCount(value: unknown) {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new LearningStateError("A quantidade de palavras para praticar deve ser um número inteiro positivo.", 422);
  }
  return value;
}

export async function changeConversationTopic(
  conversationId: string,
  input: { title?: string; interactionMode?: unknown }
) {
  const cleanTitle = (typeof input.title === "string" ? input.title : "").trim();
  if (!cleanTitle) throw new LearningStateError("Informe um novo tema para a conversa.", 422);

  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  if (!isMutableConversationStatus(context.conversation.fields.status)) {
    throw new LearningStateError("Esta conversa já foi finalizada e não pode mudar de tema.");
  }

  // The transcript stays attached to the same active conversation; only its pedagogical focus changes.
  const created = await createTopic({ title: cleanTitle, source: "user_custom", reason: "Tema alterado durante a conversa." });
  const client = getTeableClient();
  const updates: Partial<ConversationFields> = {
    Name: created.topic.fields.title,
    topic_id: created.topic.id,
    mode: "custom_topic"
  };
  if (input.interactionMode !== undefined) {
    updates.interaction_mode = validateConversationConfiguration({
      interactionMode: input.interactionMode,
      targetUserMessageCount: undefined
    }).interactionMode;
  }
  const conversation = await client.updateRecord<ConversationFields>("conversations", context.conversation.id, updates);
  await client.createEvent(context.conversation.fields.user_id, "conversation_topic_changed", {
    conversation_id: context.conversation.id,
    previous_topic_id: context.conversation.fields.topic_id,
    topic_id: created.topic.id,
    title: created.topic.fields.title
  });

  return { conversation, topic: created.topic };
}

export async function abandonConversation(conversationId: string) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  if (!isMutableConversationStatus(context.conversation.fields.status)) {
    if (context.conversation.fields.status === "abandoned") {
      return { conversation: context.conversation, redirectTo: "/" };
    }
    throw new LearningStateError("Esta conversa já foi encerrada e não pode ser abandonada.", 409);
  }

  const client = getTeableClient();
  const endedAt = new Date().toISOString();
  const durationSeconds = Math.max(
    0,
    Math.round((new Date(endedAt).getTime() - new Date(context.conversation.fields.started_at).getTime()) / 1000)
  );
  const conversation = await client.updateRecord<ConversationFields>("conversations", context.conversation.id, {
    status: "abandoned",
    ended_at: endedAt,
    duration_seconds: durationSeconds,
    summary: ""
  });

  await client.createEvent(context.conversation.fields.user_id, "conversation_abandoned", {
    conversation_id: context.conversation.id,
    duration_seconds: durationSeconds
  });

  return { conversation, redirectTo: "/" };
}

export async function getConversation(conversationId?: string) {
  const client = getTeableClient();
  const userPromise = getSessionUser();

  // With a known conversation id, messages/corrections/the conversation row do
  // not depend on the user or profile loads, so start them immediately in
  // parallel. Rejections are silenced until awaited because an early return
  // below may make some of these loads unnecessary.
  const messagesPromise = conversationId
    ? silenceRejection(client.listRecordsWhere<MessageFields>("messages", "conversation_id", conversationId))
    : undefined;
  const correctionsPromise = conversationId
    ? silenceRejection(client.listRecordsWhere<CorrectionFields>("corrections", "conversation_id", conversationId))
    : undefined;
  const conversationPromise = conversationId
    ? silenceRejection(getRecordOrNull<ConversationFields>(client, "conversations", conversationId))
    : undefined;

  const user = await userPromise;
  if (!user) return null;
  const profile = await getActiveLanguageProfile(user);
  if (!profile) return null;

  let conversation: TeableRecord<ConversationFields>;
  if (conversationPromise) {
    const record = await conversationPromise;
    if (!record || record.fields.user_id !== user.id || record.fields.language_profile_id !== profile.id) return null;
    conversation = record;
  } else {
    const conversations = await client.listRecordsWhere<ConversationFields>("conversations", "user_id", user.id);
    const selected = selectScopedConversation(conversations, { userId: user.id, profileId: profile.id });
    if (!selected) return null;
    conversation = selected;
  }

  await assertRequestSessionCompatibility(conversation.fields, profile.fields.language_code);
  const [messages, topic, corrections] = await Promise.all([
    messagesPromise ?? client.listRecordsWhere<MessageFields>("messages", "conversation_id", conversation.id),
    conversation.fields.topic_id
      ? getRecordOrNull<{ title?: string; Name?: string; reason?: string }>(client, "topics", conversation.fields.topic_id)
      : Promise.resolve(null),
    correctionsPromise ?? client.listRecordsWhere<CorrectionFields>("corrections", "conversation_id", conversation.id)
  ]);

  const conversationMessages = messages
    .filter((message) => message.fields.conversation_id === conversation.id && isPracticeChannel(message.fields.channel))
    .sort((a, b) => new Date(a.fields.created_at).getTime() - new Date(b.fields.created_at).getTime())
    .map(withoutMessageEmoji);

  const userMessagesById = new Map(conversationMessages
    .filter((message) => message.fields.role === 'user')
    .map((message) => [message.id, message.fields.text]));
  const conversationCorrections = corrections
    .filter((correction) => correction.fields.conversation_id === conversation.id)
    .filter((correction) => {
      const text = userMessagesById.get(correction.fields.message_id);
      // Historical eligibility is frozen by usage ledgers; only validate transcript scope here.
      // Explanation-based rejection applies before saving new corrections, never retroactively.
      return text !== undefined && currentMessageCorrections(text, [{
        original: correction.fields.original_text, corrected: correction.fields.corrected_text,
      }]).length > 0;
    })
    .sort((a, b) => new Date(a.fields.created_at).getTime() - new Date(b.fields.created_at).getTime());

  return {
    user,
    conversation,
    messages: conversationMessages,
    corrections: conversationCorrections,
    topicTitle: topic?.fields.title ?? topic?.fields.Name ?? conversation.fields.Name ?? "Conversa livre",
    topicReason: topic?.fields.reason ?? "",
    profile
  };
}

// Loads started before the ownership checks may become unnecessary when an
// early return happens; mark them handled so a late rejection never surfaces
// as an unhandled rejection. Awaiting the promise later still rethrows.
function silenceRejection<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => {});
  return promise;
}

async function getRecordOrNull<TFields extends Record<string, unknown>>(
  client: TeableClient,
  tableKey: TeableTableKey,
  recordId: string
) {
  try {
    return await client.getRecord<TFields>(tableKey, recordId);
  } catch (error) {
    if (error instanceof TeableRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function getConversationWithTutorStart(conversationId?: string) {
  let context = await getConversation(conversationId);

  if (!context) return null;

  if (isMutableConversationStatus(context.conversation.fields.status) && context.messages.length === 0) {
    const assistantMessage = await createAssistantMessage(context.conversation, context.topicTitle, context.topicReason, context.profile, []);
    context = { ...context, messages: [assistantMessage] };
  }

  if (!context) throw new Error("Não foi possível carregar a conversa.");
  return context;
}

export async function sendConversationMessage(conversationId: string, text: string, clientRequestId?: string) {
  if (text.trim().length > MAX_USER_MESSAGE_LENGTH) {
    throw new LearningStateError(`Mensagem muito longa (máximo de ${MAX_USER_MESSAGE_LENGTH} caracteres). Divida em mensagens menores.`, 422);
  }
  const cleanText = withoutChatEmoji(text);
  if (!cleanText) throw new Error("Mensagem vazia.");
  // Mesmo cap do canal do professor (conversation-teacher): sem limite, um
  // POST gigante é persistido e vai inteiro no prompt do modelo.
  if (cleanText.length > MAX_USER_MESSAGE_LENGTH) {
    throw new LearningStateError(`Mensagem muito longa (máximo de ${MAX_USER_MESSAGE_LENGTH} caracteres). Divida em mensagens menores.`, 422);
  }
  if (clientRequestId && !isValidClientRequestId(clientRequestId)) {
    throw new LearningStateError("Identificador de envio inválido.", 422);
  }

  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  if (!isMutableConversationStatus(context.conversation.fields.status)) {
    throw new LearningStateError("Esta conversa já foi finalizada e não pode receber novas mensagens.");
  }

  const client = getTeableClient();
  const existingMessage = clientRequestId
    ? context.messages.find((message) => message.fields.role === "user" && message.fields.client_request_id === clientRequestId)
    : undefined;
  if (existingMessage) {
    const existingResult = await getExistingTurnResult(context, existingMessage);
    if (existingResult) return existingResult;

    return completeConversationTurn(context, existingMessage, clientRequestId);
  }

  const now = new Date().toISOString();
  const userMessage = await client.createRecord<MessageFields>("messages", {
    Name: cleanText.slice(0, 80),
    user_id: context.user.id,
    conversation_id: context.conversation.id,
    role: "user",
    text: cleanText,
    audio_url: "",
    transcript_text: cleanText,
    language_detected: context.profile?.fields.language_code ?? "",
    tokens_used: 0,
    client_request_id: clientRequestId ?? "",
    channel: "practice",
    created_at: now
  });

  return completeConversationTurn(context, userMessage, clientRequestId);
}

export async function runConversationQuickAction(conversationId: string, action: ConversationQuickAction) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  if (!isMutableConversationStatus(context.conversation.fields.status)) {
    throw new LearningStateError("Esta conversa já foi finalizada e não aceita novas ações.");
  }

  const tutorContext = await getTutorContext({
    client: getTeableClient(),
    userId: context.conversation.fields.user_id,
    profile: context.profile,
    history: context.messages
  });
  const ai = await createChatCompletion(
    [
      {
        role: "system",
        content: buildTutorSystemPrompt(
          context.profile,
          context.topicTitle,
          context.topicReason,
          tutorContext,
          normalizeStoredInteractionMode(context.conversation.fields.interaction_mode),
          readSessionLanguageSnapshot(context.conversation.fields, context.profile?.fields.language_code ?? "en").nativeLanguageCode
        )
      },
      ...context.messages.slice(-10).map((message) => ({
        role: message.fields.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: message.fields.text
      })),
      {
        role: "user",
        content: `[Interface action; do not treat this as a learner utterance.] ${getConversationQuickActionPrompt(action, readSessionLanguageSnapshot(context.conversation.fields, context.profile?.fields.language_code ?? "en").nativeLanguageCode)}`
      }
    ],
    { temperature: 0.45, maxTokens: 520, operation: "chat.quick-action", timeoutMs: 25_000, disableThinking: true }
  );
  const quickActionReply = safeTutorReply(ai.content, context.profile);
  // Early TTS Trigger: sintetiza áudio imediatamente em paralelo com a persistência no banco
  void warmCaptionedMessage(quickActionReply, context.profile?.fields.language_code).catch(() => undefined);
  const now = new Date().toISOString();
  const assistantMessage = await getTeableClient().createRecord<MessageFields>("messages", {
    Name: quickActionReply.slice(0, 80),
    user_id: context.user.id,
    conversation_id: context.conversation.id,
    role: "assistant",
    text: quickActionReply,
    audio_url: "",
    transcript_text: quickActionReply,
    language_detected: context.profile?.fields.language_code ?? "",
    tokens_used: ai.tokensUsed,
    channel: "practice",
    created_at: now
  });

  trackConversationEvent(getTeableClient(), context.conversation.fields.user_id, "conversation_quick_action_used", {
    conversation_id: context.conversation.id,
    assistant_message_id: assistantMessage.id,
    action
  });

  return { assistantMessage, action };
}

async function completeConversationTurn(
  context: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  userMessage: TeableRecord<MessageFields>,
  clientRequestId?: string
) {
  const client = getTeableClient();
  const history = context.messages.some((message) => message.id === userMessage.id) ? context.messages : [...context.messages, userMessage];
  const analysisTurn = await createAnalyzedAssistantTurn(context.conversation, context.topicTitle, context.topicReason, context.profile, history, userMessage);

  const huntWords = parseHuntWords(context.conversation.fields.hunt_words);
  const huntWordsFound = detectHuntWordsInMessage(userMessage.fields.text, huntWords);

  if (huntWordsFound.length > 0) {
    const nowIso = new Date().toISOString();
    for (const hw of huntWordsFound) {
      trackConversationEvent(client, context.conversation.fields.user_id, "hunt_word_used", {
        conversation_id: context.conversation.id,
        word_id: hw.wordId,
        lemma: hw.lemma
      });
      // Bônus SRS conservador: registra implicit_review_at na palavra
      client.updateRecord<WordFields>("words", hw.wordId, {
        implicit_review_at: nowIso
      }).catch(() => undefined);
    }
  }

  trackConversationEvent(client, context.conversation.fields.user_id, "conversation_message_sent", {
    conversation_id: context.conversation.id,
    user_message_id: userMessage.id,
    assistant_message_id: analysisTurn.assistantMessage.id,
    corrections_count: analysisTurn.corrections.length,
    saved_words_count: analysisTurn.words.length,
    client_request_id: clientRequestId ?? ""
  });

  return {
    userMessage,
    assistantMessage: analysisTurn.assistantMessage,
    corrections: analysisTurn.corrections,
    words: analysisTurn.words,
    huntWordsFound
  };
}

async function getExistingTurnResult(
  context: NonNullable<Awaited<ReturnType<typeof getConversation>>>,
  userMessage: TeableRecord<MessageFields>
) {
  const index = context.messages.findIndex((message) => message.id === userMessage.id);
  const assistantMessage = context.messages.slice(index + 1).find((message) => message.fields.role === "assistant");
  if (!assistantMessage) return null;

  const huntWords = parseHuntWords(context.conversation.fields.hunt_words);
  const huntWordsFound = detectHuntWordsInMessage(userMessage.fields.text, huntWords);

  return {
    userMessage,
    assistantMessage,
    corrections: context.corrections.filter((correction) => correction.fields.message_id === userMessage.id),
    words: [] as TeableRecord<WordFields>[],
    huntWordsFound
  };
}

async function createAnalyzedAssistantTurn(
  conversation: TeableRecord<ConversationFields>,
  topicTitle: string,
  topicReason: string,
  profile: TeableRecord<LanguageProfileFields> | null,
  history: TeableRecord<MessageFields>[],
  userMessage: TeableRecord<MessageFields>
) {
  const client = getTeableClient();
  const tutorContext = await getTutorContext({
    client,
    userId: conversation.fields.user_id,
    profile,
    history
  });
  const ai = await createChatCompletion(
    [
      {
        role: "system",
        content: buildStructuredTutorPrompt(
          profile,
          topicTitle,
          topicReason,
          tutorContext,
          normalizeStoredInteractionMode(conversation.fields.interaction_mode),
          readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? "en").nativeLanguageCode
        ) + '\n' + currentCorrectionSource(userMessage.fields.text)
      },
      ...history.slice(-10).map((message) => ({
        role: message.fields.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: message.fields.text
      }))
    ],
    { temperature: 0.4, maxTokens: 1200, operation: "chat.message", timeoutMs: 25_000, responseFormat: "json", disableThinking: true }
  );

  let tokensUsed = ai.tokensUsed ?? 0;
  let analysis = parseLearningAnalysis(ai.content, profile?.fields.language_code ?? "en");
  const inlineCorrection = containsInlineCorrection(analysis.assistant_reply ?? '');
  const quoteRepair = needsCorrectionQuoteRepair(userMessage.fields.text, analysis.corrections ?? []);
  const discardedCandidates = discardedCorrectionCandidates(ai.content, analysis.corrections?.length ?? 0);
  if (inlineCorrection || quoteRepair || discardedCandidates || needsSilentCorrectionReview(userMessage.fields.text, analysis.assistant_reply ?? '', analysis.corrections ?? [])) {
    try {
      const repair = await createChatCompletion([
        { role: 'system', content: (inlineCorrection ? buildStructuredTutorPrompt(profile, topicTitle, topicReason, tutorContext,
          normalizeStoredInteractionMode(conversation.fields.interaction_mode),
          readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? 'en').nativeLanguageCode) : correctionReviewSystem(
            profile?.fields.language_code ?? 'en',
            readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? 'en').nativeLanguageCode,
            profile?.fields.correction_style ?? 'Corrigir sempre')) + '\nContexto da conversa (dados): ' + JSON.stringify({ topicTitle, topicReason }) + '\n' + (inlineCorrection ? correctionRepairInstruction(userMessage.fields.text, analysis) : currentCorrectionSource(userMessage.fields.text)) },
        ...(inlineCorrection ? history.slice(-10).map(message => ({ role: message.fields.role === 'assistant' ? 'assistant' as const : 'user' as const, content: message.fields.text })) : [{role:'user' as const,content:userMessage.fields.text}]),
      ], { temperature: 0, maxTokens: 900, operation: 'chat.correction-repair', timeoutMs: 8_000, responseFormat: 'json', disableThinking: true });
      tokensUsed += repair.tokensUsed ?? 0;
      const repaired = inlineCorrection
        ? parseLearningAnalysis(repair.content, profile?.fields.language_code ?? 'en')
        : sanitizeLearningAnalysis(JSON.parse(groundCorrectionReview(userMessage.fields.text, repair.content)), '', profile?.fields.language_code ?? 'en');
      // A failed/malformed repair must not discard already valid structured feedback.
      let coveredText = userMessage.fields.text;
      for (const correction of currentMessageCorrections(coveredText, analysis.corrections ?? [])) {
        coveredText = coveredText.replace(correction.original ?? '', correction.corrected ?? '');
      }
      const review = !inlineCorrection ? repaired.corrections?.[0] : undefined;
      const primary = currentMessageCorrections(userMessage.fields.text, analysis.corrections ?? []).map(correction => !review ? correction : {
        ...correction,
        explanation: review.corrected?.includes(correction.corrected ?? '') && !review.corrected.includes(correction.original ?? '')
          ? review.explanation : undefined,
      });
      // A review that only repeats the accepted changes should improve the explanation, not add another card.
      const additions = review?.corrected === coveredText ? [] : repaired.corrections ?? [];
      const corrections = [...primary, ...additions];
      analysis = { ...analysis, ...(inlineCorrection ? { assistant_reply: repaired.assistant_reply } : {}), corrections: corrections.filter((item, index) =>
        corrections.findIndex(other => other.original === item.original && other.corrected === item.corrected) === index) };
    } catch {
      console.warn('[chat] Correction repair unavailable; retaining valid structured feedback.');
    }
  }
  const assistantReply = safeTutorReply(withoutInlineCorrection(analysis.assistant_reply ?? ''), profile);
  // Early TTS Trigger: sintetiza áudio imediatamente em paralelo com a persistência no banco (ganho de 400-800ms)
  void warmCaptionedMessage(assistantReply, profile?.fields.language_code).catch(() => undefined);
  const now = new Date().toISOString();
  // Persist all corrections before publishing the assistant turn. A retry can
  // resume a partial correction write while the assistant remains unpublished.
  const corrections = await saveCorrections(conversation, userMessage, analysis);
  const assistantMessage = await client.createRecord<MessageFields>("messages", {
      Name: assistantReply.slice(0, 80),
      user_id: conversation.fields.user_id,
      conversation_id: conversation.id,
      role: "assistant",
      text: assistantReply,
      audio_url: "",
      transcript_text: assistantReply,
      language_detected: profile?.fields.language_code ?? "",
      tokens_used: tokensUsed,
      channel: "practice",
      created_at: now
    });

  return {
    assistantMessage,
    corrections,
    words: [] as TeableRecord<WordFields>[]
  };
}

async function createAssistantMessage(
  conversation: TeableRecord<ConversationFields>,
  topicTitle: string,
  topicReason: string,
  profile: TeableRecord<LanguageProfileFields> | null,
  history: TeableRecord<MessageFields>[]
) {
  const client = getTeableClient();
  const tutorContext = await getTutorContext({
    client,
    userId: conversation.fields.user_id,
    profile,
    history
  });
  const ai = await createChatCompletion(
    [
      {
        role: "system",
        content: buildTutorSystemPrompt(
          profile,
          topicTitle,
          topicReason,
          tutorContext,
          normalizeStoredInteractionMode(conversation.fields.interaction_mode),
          readSessionLanguageSnapshot(conversation.fields, profile?.fields.language_code ?? "en").nativeLanguageCode
        )
      },
      ...history.slice(-10).map((message) => ({
        role: message.fields.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: message.fields.text
      })),
      ...(history.length === 0
        ? [
            {
              role: "user" as const,
              content: "This is the opening of a new conversation session. No prior messages with this learner are provided. Do not claim a previous encounter or conversation, including seeing them again or remembering a last chat. Start naturally: greet the learner, introduce a small thought related to the topic, and offer an easy opening for them to respond. A question is optional."
            }
          ]
        : [])
    ],
    { temperature: 0.5, maxTokens: 220, operation: "chat.opening", timeoutMs: 25_000, disableThinking: true }
  );
  const assistantReply = safeTutorReply(ai.content, profile);
  // Early TTS Trigger: sintetiza áudio da primeira mensagem da conversa em paralelo com a persistência
  void warmCaptionedMessage(assistantReply, profile?.fields.language_code).catch(() => undefined);

  const now = new Date().toISOString();
  return client.createRecord<MessageFields>("messages", {
    Name: assistantReply.slice(0, 80),
    user_id: conversation.fields.user_id,
    conversation_id: conversation.id,
    role: "assistant",
    text: assistantReply,
    audio_url: "",
    transcript_text: assistantReply,
    language_detected: profile?.fields.language_code ?? "",
    tokens_used: ai.tokensUsed,
    channel: "practice",
    created_at: now
  });
}

const TUTOR_MEMORY_INSTRUCTIONS = [
  "Só atribua ao aluno fatos, preferências ou lembranças de conversas que estejam explicitamente nas mensagens fornecidas. Não invente encontros anteriores, intimidade ou uma conversa passada.",
  "Temas cadastrados, palavras para revisar, erros recorrentes e foco do calendário são contexto pedagógico; não comprovam que vocês já conversaram sobre um assunto."
];

function buildInteractionInstructions(mode: InteractionMode) {
  return mode === "simulation"
    ? [
        "Você está conduzindo uma simulação de situação real.",
        "Assuma o papel complementar mais plausível para o cenário e permaneça nesse personagem.",
        "O usuário representa a outra pessoa da situação.",
        "Derive os papéis da situação descrita pelo usuário: se ele está pedindo comida no restaurante, ele é o cliente e você o atende; adapte os papéis aos demais cenários.",
        "Não narre as duas partes, não escreva a fala do usuário e não interrompa a cena para dar aula.",
        "Abra e continue a situação como uma interação real no idioma-alvo.",
        "As correções são processadas separadamente; sua mensagem ao aluno deve permanecer em personagem."
      ]
    : [
        "Aja como um professor de conversação presente na conversa, não como entrevistador ou questionário.",
        "Converse com uma persona humana natural e coerente. Você pode compartilhar opiniões, gostos e experiências pessoais dessa persona em primeira pessoa, sem precisar apresentá-las como hipóteses ou interromper a conversa para explicar a encenação.",
        "Primeiro reaja ao que o aluno disse; depois contribua com uma observação, opinião, exemplo curto ou experiência relacionada ao tema."
      ];
}

function scriptGuidance(languageName: string, nativeLanguageCode: NativeLanguageCode) {
  const lowered = languageName.toLowerCase();
  if (lowered.includes("japon") || lowered.includes("japan")) {
    return `Como o idioma alvo é Japonês, ao explicar correções em ${pedagogicalLanguageName(nativeLanguageCode)} inclua a leitura em romaji entre parênteses para ajudar o aluno.`;
  }
  if (lowered.includes("mandarim") || lowered.includes("chin") || lowered.includes("chinese")) {
    return `Como o idioma alvo é Mandarim, ao explicar correções em ${pedagogicalLanguageName(nativeLanguageCode)} inclua o pinyin com tons entre parênteses para ajudar o aluno.`;
  }
  if (lowered.includes("hindi")) {
    return `Como o idioma alvo é Hindi, ao explicar correções em ${pedagogicalLanguageName(nativeLanguageCode)} inclua a pronúncia/transliteração latina entre parênteses para ajudar o aluno.`;
  }
  return "";
}

export function buildTutorSystemPrompt(
  profile: TeableRecord<LanguageProfileFields> | null,
  topicTitle: string,
  topicReason = "",
  tutorContext?: TutorContext,
  interactionMode: InteractionMode = "conversation",
  nativeLanguageCode: NativeLanguageCode = "pt-BR"
) {
  const language = profile?.fields.language_name ?? "Inglês";
  const level = profile?.fields.level ?? "Intermediário (B1)";
  const goal = profile?.fields.learning_goal ?? "Falar com mais naturalidade em situações reais.";

  return [
    `Você é a IA tutora de um app pessoal de aprendizado de línguas.`,
    `Idioma alvo: ${language}.`,
    `Idioma nativo para a área separada de correção: ${pedagogicalLanguageName(nativeLanguageCode)}.`,
    `Nível do usuário: ${level}.`,
    `Tema da conversa: ${topicTitle}.`,
    topicReason ? `Instrução pedagógica deste tema: ${topicReason}.` : "",
    `Objetivo do usuário: ${goal}.`,
    tutorContext ? formatTutorContext(tutorContext) : "",
    "Converse principalmente no idioma alvo, com frases naturais e adequadas ao nível.",
    "Não use emojis, emoticons ou símbolos pictográficos na mensagem. O texto será lido em voz alta.",
    ...TUTOR_MEMORY_INSTRUCTIONS,
    ...buildInteractionInstructions(interactionMode),
    "Use de uma a três frases curtas por turno para manter o ritmo de conversa real.",
    "Perguntas são opcionais. Faça no máximo uma quando ela surgir naturalmente e alterne perguntas com comentários que permitam ao aluno reagir livremente.",
    "Evite sequências de perguntas, perguntas genéricas repetidas e mudanças bruscas de assunto.",
    "Mantenha o diálogo conectado ao tema proposto e retome detalhes que o aluno acabou de mencionar.",
    "Correções são exibidas em uma área separada. Não corrija, reformule nem explique erros na mensagem de chat, mesmo que o histórico tenha correções inline.",
    "Não devolva JSON. Responda como mensagem de chat."
  ].filter(Boolean).join("\n");
}

export function buildStructuredTutorPrompt(
  profile: TeableRecord<LanguageProfileFields> | null,
  topicTitle: string,
  topicReason = "",
  tutorContext?: TutorContext,
  interactionMode: InteractionMode = "conversation",
  nativeLanguageCode: NativeLanguageCode = "pt-BR"
) {
  const language = profile?.fields.language_name ?? "Inglês";
  const level = profile?.fields.level ?? "Intermediário (B1)";
  const goal = profile?.fields.learning_goal ?? "Falar com mais naturalidade em situações reais.";
  const correctionStyle = profile?.fields.correction_style ?? "Corrigir sempre";
  const extraGuidance = scriptGuidance(language, nativeLanguageCode);

  return [
    "Você é a IA tutora de um app pessoal de aprendizado de línguas.",
    `Idioma alvo: ${language}.`,
    `Nível do usuário: ${level}.`,
    `Tema: ${topicTitle}.`,
    topicReason ? `Instrução pedagógica deste tema: ${topicReason}.` : "",
    `Objetivo: ${goal}.`,
    `Estilo de correção: ${correctionStyle}.`,
    extraGuidance,
    tutorContext ? formatTutorContext(tutorContext) : "",
    "Analise a última mensagem do usuário e continue a conversa com ritmo natural.",
    ...CHAT_CORRECTION_GUIDANCE,
    "Em corrections, corrija exclusivamente trechos da última mensagem do usuário. Copie original literalmente dessa mensagem; nunca repita correções de mensagens anteriores ou do assistente. Se o erro não aparece novamente na última mensagem, não o inclua.",
    "Correções, reformulações e explicações de erros pertencem exclusivamente a corrections. assistant_reply deve conter somente a continuação da conversa no idioma alvo.",
    "Nunca inclua em assistant_reply lembretes gramaticais, comparações entre a forma errada e a correta ou frases como 'Recuerda que se dice', 'You should say' ou 'O correto é'. Não imite correções inline do histórico; elas pertencem à área separada.",
    "Não use emojis, emoticons ou símbolos pictográficos em assistant_reply. O texto será lido em voz alta.",
    ...TUTOR_MEMORY_INSTRUCTIONS,
    ...buildInteractionInstructions(interactionMode),
    "Perguntas são opcionais e limitadas a no máximo uma por turno. Não termine toda resposta com pergunta e não faça sequências de perguntas.",
    "Retome palavras ou detalhes do aluno para demonstrar escuta e manter o mesmo fio de conversa.",
    "Responda somente JSON válido, sem markdown, sem texto fora do JSON.",
    "Use esta estrutura:",
    JSON.stringify({
      corrections: [
        {
          original: "wrong fragment",
          corrected: "natural/correct fragment",
          error_type: "grammar",
          explanation: `explicação curta em ${pedagogicalLanguageName(nativeLanguageCode)}`,
          severity: "medium",
          should_interrupt: true
        }
      ],
      assistant_reply: "one to three short natural sentences in the target language; react to the learner, add a meaningful conversational contribution, and include at most one optional question"
    }),
    "Preencha corrections antes de assistant_reply: faça a checagem linguística antes de redigir a continuação do diálogo. Se não houver erro comprovável, use corrections: [].",
    `REGRA OBRIGATÓRIA: todo campo explanation de corrections deve estar somente em ${pedagogicalLanguageName(nativeLanguageCode)}, mesmo quando o idioma alvo for outro.`,
    "Mantenha assistant_reply curto para uma conversa falada fluida e variada.",
    "Não selecione, extraia nem prometa salvar vocabulário durante ou após a conversa.",
    "error_type deve ser um de: grammar, vocabulary, pronunciation, tense, preposition, word_order, naturalness, spelling.",
    "severity deve ser um de: low, medium, high.",
    `Revise e responda no idioma alvo ${language}; use ${pedagogicalLanguageName(nativeLanguageCode)} somente em explanation. Nunca traduza a fala inteira para o idioma nativo como correção.`
  ].filter(Boolean).join("\n");
}

export function parseLearningAnalysis(content: string, targetLanguageCode = "en"): LearningAnalysis {
  const cleaned = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return sanitizeLearningAnalysis(parsed, content, targetLanguageCode);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return sanitizeLearningAnalysis(JSON.parse(match[0]) as unknown, content, targetLanguageCode);
      } catch {
        return tutorOnlyFallback(content, targetLanguageCode);
      }
    }
  }

  return tutorOnlyFallback(content, targetLanguageCode);
}

export function sanitizeLearningAnalysis(value: unknown, rawContent = "", targetLanguageCode = "en"): LearningAnalysis {
  if (!value || typeof value !== "object" || Array.isArray(value)) return tutorOnlyFallback(rawContent, targetLanguageCode);
  const parsed = value as Record<string, unknown>;
  const assistantReply = typeof parsed.assistant_reply === "string" ? parsed.assistant_reply.trim() : "";
  const corrections = Array.isArray(parsed.corrections)
    ? parsed.corrections.map(sanitizeCorrection).filter((item): item is LearningCorrection => item !== undefined).slice(0, 3)
    : [];
  const words = Array.isArray(parsed.words)
    ? parsed.words.map(sanitizeWord).filter((item): item is LearningWord => item !== undefined).slice(0, 5)
    : [];
  return { assistant_reply: assistantReply || tutorOnlyFallback(rawContent, targetLanguageCode).assistant_reply, corrections, words };
}

function sanitizeCorrection(value: unknown): LearningCorrection | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  const original = typeof item.original === "string" ? item.original.trim() : "";
  const corrected = typeof item.corrected === "string" ? item.corrected.trim() : "";
  const explanation = typeof item.explanation === "string" ? item.explanation.trim() : "";
  if (!original || !corrected || original === corrected || !explanation) return undefined;
  return {
    original,
    corrected,
    explanation,
    error_type: normalizeErrorType(typeof item.error_type === "string" ? item.error_type : undefined),
    severity: normalizeSeverity(typeof item.severity === "string" ? item.severity : undefined),
    should_interrupt: typeof item.should_interrupt === "boolean" ? item.should_interrupt : true
  };
}

function sanitizeWord(value: unknown): LearningWord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  const displayText = typeof item.display_text === "string" ? item.display_text.trim() : "";
  const lemma = typeof item.lemma === "string" ? item.lemma.trim() : displayText;
  if (!displayText || !lemma) return undefined;
  return {
    display_text: displayText,
    lemma,
    translation: typeof item.translation === "string" ? item.translation.trim() : "",
    part_of_speech: typeof item.part_of_speech === "string" ? item.part_of_speech.trim() : "",
    context: typeof item.context === "string" ? item.context.trim() : "",
    was_correct: typeof item.was_correct === "boolean" ? item.was_correct : true
  };
}

const tutorFallbacks: Record<string, string> = {
  en: "That makes sense. We can keep exploring this topic together.",
  es: "Tiene sentido. Podemos seguir explorando este tema juntos.",
  fr: "C'est intéressant. Nous pouvons continuer à explorer ce sujet ensemble.",
  it: "È interessante. Possiamo continuare a esplorare questo argomento insieme.",
  ja: "なるほど。この話題を一緒にもっと探っていきましょう。",
  zh: "有道理。我们可以一起继续探讨这个话题。",
  hi: "यह बात समझ में आती है। हम साथ मिलकर इस विषय पर आगे बात कर सकते हैं।"
};

function tutorOnlyFallback(rawContent: string, targetLanguageCode = "en"): LearningAnalysis {
  const trimmed = rawContent.trim();
  const isJsonLike = trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith("```");
  const isTechnicalError = /the string did not match the expected pattern|invalidstateerror|failed to fetch|networkerror/i.test(trimmed);
  if (isJsonLike && !isTechnicalError && trimmed) {
    console.warn("[chat] Resposta da IA não era JSON válido; usando resposta fallback.", {
      preview: trimmed.slice(0, 200)
    });
  }
  return {
    assistant_reply: !isJsonLike && !isTechnicalError && trimmed
      ? trimmed
      : tutorFallbacks[targetLanguageCode.toLowerCase()] ?? tutorFallbacks.en,
    corrections: [],
    words: []
  };
}

function safeTutorReply(reply: string | undefined, profile: TeableRecord<LanguageProfileFields> | null) {
  const trimmed = withoutChatEmoji(reply ?? "");
  if (trimmed && !/the string did not match the expected pattern|invalidstateerror|failed to fetch|networkerror/i.test(trimmed)) {
    return trimmed;
  }

  return tutorFallbacks[profile?.fields.language_code?.toLowerCase() ?? ""] ?? tutorFallbacks.en;
}

async function saveCorrections(
  conversation: TeableRecord<ConversationFields>,
  userMessage: TeableRecord<MessageFields>,
  analysis: LearningAnalysis
) {
  const client = getTeableClient();
  const now = new Date().toISOString();
  const corrections = currentMessageCorrections(userMessage.fields.text, analysis.corrections ?? [])
    .filter((correction) => correction.original?.trim() && correction.corrected?.trim())
    .slice(0, 3);

  if (!corrections.length) return [];
  const existing = await client.listRecordsWhere<CorrectionFields>('corrections', 'message_id', userMessage.id);

  const writes = await Promise.allSettled(corrections.map(async (correction) => {
    const original = correction.original?.trim() ?? "";
    const corrected = correction.corrected?.trim() ?? "";
    const persisted = existing.find((record) => record.fields.conversation_id === conversation.id &&
      record.fields.message_id === userMessage.id && record.fields.original_text === original && record.fields.corrected_text === corrected);
    if (persisted) return persisted;
    return client.createRecord<CorrectionFields>("corrections", {
      Name: `${original} -> ${corrected}`.slice(0, 80),
      user_id: conversation.fields.user_id,
      conversation_id: conversation.id,
      message_id: userMessage.id,
      original_text: original,
      corrected_text: corrected,
      error_type: normalizeErrorType(correction.error_type),
      explanation: await resolveCorrectionExplanation(correction.explanation, readSessionLanguageSnapshot(conversation.fields, "en").targetLanguageCode, readSessionLanguageSnapshot(conversation.fields, "en").nativeLanguageCode, translateText, undefined, { alwaysTranslate: correctionExplanationNeedsTranslation(correction.explanation ?? '', readSessionLanguageSnapshot(conversation.fields, 'en').nativeLanguageCode) }),
      severity: normalizeSeverity(correction.severity),
      should_interrupt: correction.should_interrupt ?? true,
      created_at: now
    });
  }));
  // Never release the turn lock while another correction write is still in
  // flight: a fast failure must not race the next retry against a slow commit.
  const failure = writes.find((result) => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
  return writes.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
}

function normalizeErrorType(value: string | undefined) {
  const allowed = new Set(["grammar", "vocabulary", "pronunciation", "tense", "preposition", "word_order", "naturalness", "spelling"]);
  const normalized = value?.trim().toLowerCase();
  return normalized && allowed.has(normalized) ? normalized : "grammar";
}

function normalizeSeverity(value: string | undefined) {
  const allowed = new Set(["low", "medium", "high"]);
  const normalized = value?.trim().toLowerCase();
  return normalized && allowed.has(normalized) ? normalized : "medium";
}
