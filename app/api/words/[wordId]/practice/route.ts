import { isNewConversationVocabularyPolicy } from "@/lib/learning/conversation-vocabulary-policy";
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { startWordPractice } from "@/lib/learning/words";

export async function POST(request: Request, context: { params: Promise<{ wordId: string }> }) {
  try {
    const { wordId } = await context.params;
    const body = await request.json().catch(() => ({})) as { vocabularyPolicy?: unknown; vocabularyModel?: unknown };
    if (body.vocabularyPolicy !== undefined && (!isNewConversationVocabularyPolicy(body.vocabularyPolicy) || body.vocabularyModel !== 'surface-v1')) return jsonOk({ ok: false, error: 'Invalid vocabulary policy.' }, { status: 400 });
    const result = await startWordPractice(wordId, isNewConversationVocabularyPolicy(body.vocabularyPolicy) ? { vocabularyPolicy: body.vocabularyPolicy } : {});
    return jsonOk({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
