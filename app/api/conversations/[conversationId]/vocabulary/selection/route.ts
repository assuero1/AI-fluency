import { handleApiError, jsonError, jsonOk } from '@/lib/api/responses';
import { getSelectedVocabularyGroups } from '@/lib/learning/vocabulary-selection';

export async function POST(request: Request, context: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await context.params;
    const body = await request.json() as { messageId?: unknown; text?: unknown };
    if (typeof body.messageId !== 'string' || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 100) return jsonError('Selecione uma palavra da mensagem.', 422);
    return jsonOk({ ok: true, groups: await getSelectedVocabularyGroups(conversationId, body.messageId, body.text) });
  } catch (error) { return handleApiError(error); }
}
