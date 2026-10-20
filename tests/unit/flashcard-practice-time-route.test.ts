import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../../lib/supabase/server', () => ({ getRequestSupabaseClient: async () => ({ rpc }) }));
vi.mock('../../lib/api/responses', () => ({
  jsonOk: (body: unknown) => Response.json(body),
  handleApiError: (error: { message: string; status?: number }) => Response.json({ ok: false, error: error.message }, { status: error.status ?? 500 }),
}));
import { POST } from '../../app/api/practice/flashcards/time/route';
const body = { sessionId: 'a7f5f490-87a9-4bc0-a281-734ce9859847', segmentId: 'android-segment-1', activeMs: 12000 };
const request = (payload: unknown) => new Request('https://talkito-mu.vercel.app/api/practice/flashcards/time', { method: 'POST', body: JSON.stringify(payload) });

describe('flashcard practice time route used before Android completion', () => {
  beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ error: null }); });
  it('persists the final checkpoint and returns JSON success', async () => {
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('checkpoint_flashcard_practice_time', {
      p_session_id: body.sessionId, p_segment_id: body.segmentId, p_active_ms: body.activeMs,
    });
  });
  it('rejects invalid duration before reaching the database', async () => {
    expect((await POST(request({ ...body, activeMs: -1 }))).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('returns a structured error if the checkpoint cannot be saved', async () => {
    rpc.mockResolvedValue({ error: { code: '42501' } });
    const response = await POST(request(body));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, error: 'Não foi possível salvar o tempo de prática.' });
  });
});
