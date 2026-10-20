import { conversationVocabularyPolicy } from '@/lib/learning/conversation-vocabulary-policy';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getConversationWithTutorStart } from "@/lib/learning/conversations";

export async function GET(request: Request) {
  try {
    const conversationId = new URL(request.url).searchParams.get("conversationId") ?? undefined;
    const context = await getConversationWithTutorStart(conversationId);
    return jsonOk({ ok: true, context, vocabularyPolicy: context ? await conversationVocabularyPolicy(context.conversation) : 'legacy' });
  } catch (error) {
    return handleApiError(error);
  }
}
