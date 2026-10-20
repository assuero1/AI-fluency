import { handleApiError, jsonOk } from "@/lib/api/responses";
import { recordKnownVocabularyUsage } from "@/lib/learning/vocabulary-selection";
import { endConversation } from "@/lib/learning/feedback";
import { warmNewWordsInventory } from "@/lib/learning/new-words";
import { after } from "next/server";

export async function POST(request: Request, context: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await context.params;
    const body = (await request.json().catch(() => null)) as { pausedMs?: unknown; vocabularyModel?: unknown } | null;
    if (body?.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: "Invalid vocabulary model." }, { status: 400 });
    let reinforcement: Awaited<ReturnType<typeof recordKnownVocabularyUsage>> | undefined;
    const result = await endConversation(conversationId, {
      pausedMs: typeof body?.pausedMs === "number" ? body.pausedMs : 0,
      beforeCompletion: async () => {
        reinforcement = await recordKnownVocabularyUsage(conversationId, body?.vocabularyModel === 'surface-v1' ? { vocabularyModel: 'surface-v1' } : {});
      },
    });
    if (reinforcement?.vocabularyPolicy !== 'word-count-new-only-v1') after(() => warmNewWordsInventory(result.conversation.fields.language_profile_id, result.conversation.fields.native_language_code ?? 'pt-BR'));
    return jsonOk({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
