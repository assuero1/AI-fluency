import { completeFastConversation, processFastCompletion } from '@/lib/learning/fast-completion';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { recordKnownVocabularyUsage } from "@/lib/learning/vocabulary-selection";
import { endConversation } from "@/lib/learning/feedback";
import { after } from "next/server";

export async function POST(request: Request, context: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await context.params;
    const body = (await request.json().catch(() => null)) as { pausedMs?: unknown; vocabularyModel?: unknown; completionMode?: unknown; completionPreview?: unknown } | null;
    if (body?.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: "Invalid vocabulary model." }, { status: 400 });
    if (body?.completionMode !== undefined && body.completionMode !== 'fast-v1' && body.completionMode !== 'legacy') return jsonOk({ ok: false, error: 'Invalid completion mode.' }, { status: 400 });
    if (body?.completionMode !== 'legacy') {
      const began = performance.now();
      const result = await completeFastConversation(conversationId, { pausedMs: typeof body?.pausedMs === 'number' ? body.pausedMs : 0, completionPreview: body?.completionPreview });
      after(() => processFastCompletion(conversationId).catch(() => { console.warn('[chat-completion] background work pending'); }));
      return jsonOk({ ok: true, ...result }, { status: 201, headers: { 'Server-Timing': `completion;dur=${Math.round(performance.now() - began)}` } });
    }
    const result = await endConversation(conversationId, {
      pausedMs: typeof body?.pausedMs === "number" ? body.pausedMs : 0,
      beforeCompletion: async () => {
        await recordKnownVocabularyUsage(conversationId, body?.vocabularyModel === 'surface-v1' ? { vocabularyModel: 'surface-v1' } : {});
      },
    });
    return jsonOk({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
