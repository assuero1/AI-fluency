import 'server-only';
import { getTeableClient } from '@/lib/supabase/client';
import { getSessionUser, UnauthenticatedError } from './profile';
import { LearningStateError } from './access';

export const CONTENT_REPORT_REASONS = ['sexual', 'violence', 'drugs', 'hate', 'other'] as const;
export async function reportAiContent(messageId: unknown, reason: unknown) {
  if (typeof messageId !== 'string' || messageId.length > 100 || !messageId || !CONTENT_REPORT_REASONS.includes(reason as typeof CONTENT_REPORT_REASONS[number])) {
    throw new LearningStateError('Escolha uma resposta e um motivo válido.', 400);
  }
  const user = await getSessionUser();
  if (!user) throw new UnauthenticatedError('Entre para denunciar uma resposta.');
  const client = getTeableClient();
  const message = await client.getRecord<{ user_id: string; conversation_id: string; role: string; text: string }>('messages', messageId);
  if (message.fields.user_id !== user.id || message.fields.role !== 'assistant') throw new LearningStateError('Resposta não encontrada.', 404);
  await client.createEvent(user.id, 'ai_content_reported', {
    message_id: message.id, conversation_id: message.fields.conversation_id,
    reason, text: message.fields.text, status: 'pending'
  });
  return { ok: true };
}
