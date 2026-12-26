import { getConversation } from '@/lib/learning/conversations';
import { LearningStateError } from '@/lib/learning/access';
import { after } from 'next/server';
import { getFastCompletionSummary, processFastCompletion, assessmentNeedsWork } from '@/lib/learning/fast-completion';
import { HUNT_WORDS_ONLY } from "@/lib/learning/conversation-vocabulary-policy";
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getConversationSummary } from "@/lib/learning/feedback";

export async function GET(_request: Request, context: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await context.params;
    const conversation = await getConversation(conversationId);
    if (!conversation) throw new LearningStateError('Conversa não encontrada.', 404);
    if (conversation.conversation.fields.status === 'completed' && conversation.conversation.fields.completion_review) {
      const fast = await getFastCompletionSummary(conversation);
      if (assessmentNeedsWork(fast.conversation.fields.completion_review) || fast.conversation.fields.completion_effects_pending) after(() => processFastCompletion(conversationId).catch(() => { console.warn('[chat-completion] recovery pending'); }));
      return jsonOk({ ok: true, ...fast });
    }
    const result = await getConversationSummary(conversationId, conversation);
    return jsonOk({ ok: true, ...result, vocabularyPolicy: HUNT_WORDS_ONLY });
  } catch (error) {
    return handleApiError(error);
  }
}
