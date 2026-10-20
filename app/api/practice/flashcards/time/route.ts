import { handleApiError, jsonOk } from '@/lib/api/responses';
import { getRequestSupabaseClient } from '@/lib/supabase/server';
import { LearningStateError } from '@/lib/learning/access';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (typeof body.sessionId !== 'string' || !uuid.test(body.sessionId)
      || typeof body.segmentId !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(body.segmentId)
      || !Number.isSafeInteger(body.activeMs) || body.activeMs < 0 || body.activeMs > 86_400_000) {
      throw new LearningStateError('Tempo de prática inválido.', 422);
    }
    const client = await getRequestSupabaseClient();
    const { error } = await client.rpc('checkpoint_flashcard_practice_time', {
      p_session_id: body.sessionId, p_segment_id: body.segmentId, p_active_ms: body.activeMs,
    });
    if (error) throw new LearningStateError('Não foi possível salvar o tempo de prática.', error.code === '42501' ? 403 : 503);
    return jsonOk({ ok: true });
  } catch (error) { return handleApiError(error); }
}
