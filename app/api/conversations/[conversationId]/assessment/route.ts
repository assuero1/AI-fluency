import { after } from 'next/server';
import { handleApiError, jsonOk } from '@/lib/api/responses';
import { processFastCompletion, queueFastAssessmentRetry } from '@/lib/learning/fast-completion';
export async function POST(_request: Request, context: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await context.params;
    await queueFastAssessmentRetry(conversationId);
    after(() => processFastCompletion(conversationId).catch(() => { console.warn('[chat-completion] retry pending'); }));
    return jsonOk({ ok: true }, { status: 202 });
  } catch (error) { return handleApiError(error); }
}
