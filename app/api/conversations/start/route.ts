import { isNewConversationVocabularyPolicy } from "@/lib/learning/conversation-vocabulary-policy";
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { after } from "next/server";
import { flushConversationEventWrites, startConversation } from "@/lib/learning/conversations";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: 'Invalid vocabulary model.' }, { status: 400 });
    if (body.vocabularyPolicy !== undefined && (!isNewConversationVocabularyPolicy(body.vocabularyPolicy) || body.vocabularyModel !== 'surface-v1')) return jsonOk({ ok: false, error: 'Invalid vocabulary policy.' }, { status: 400 });
    const result = await startConversation({
      topicId: typeof body.topicId === "string" ? body.topicId : undefined,
      title: typeof body.title === "string" ? body.title : undefined,
      mode: typeof body.mode === "string" ? body.mode : undefined,
      source: typeof body.source === "string" ? body.source : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      interactionMode: body.interactionMode,
      targetUserMessageCount: body.targetUserMessageCount,
      huntWordIds: (Array.isArray(body.huntWordIds) || typeof body.huntWordIds === "string") ? body.huntWordIds : undefined,
      huntWordCount: body.huntWordCount,
      vocabularyModel: body.vocabularyModel,
      vocabularyPolicy: body.vocabularyPolicy
    });

    after(() => flushConversationEventWrites());

    return jsonOk({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
