import { withVocabularyTelemetry } from "@/lib/learning/vocabulary-telemetry";
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getConversationVocabularyGroups, getConversationVocabularyInput } from "@/lib/learning/vocabulary-selection";

export async function GET(request: Request, context: { params: Promise<{ conversationId: string }> }) {
  return withVocabularyTelemetry(async () => {
    try {
      const { conversationId } = await context.params;
      if (new URL(request.url).searchParams.get("mode") === "input") return jsonOk({ ok: true, ...(await getConversationVocabularyInput(conversationId)) });
      const groups = await getConversationVocabularyGroups(conversationId);
      return jsonOk({ ok: true, groups, unresolvedCount: groups.unresolvedCount ?? 0 });
    } catch (error) {
      return handleApiError(error);
    }
  });
}

export async function POST(request: Request, context: { params: Promise<{ conversationId: string }> }) {
  return withVocabularyTelemetry(async () => {
    try {
      const { conversationId } = await context.params;
      const body = await request.json() as { newCandidateIds?: unknown; includeNewSenses?: unknown; vocabularyModel?: unknown; retryUnresolved?: unknown };
      if (body.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: "Invalid vocabulary model." }, { status: 400 });
      if (body.retryUnresolved !== undefined && typeof body.retryUnresolved !== 'boolean') return jsonOk({ ok: false, error: 'Invalid vocabulary retry option.' }, { status: 400 });
      if (body.includeNewSenses !== undefined && typeof body.includeNewSenses !== 'boolean') return jsonOk({ ok: false, error: "Invalid sense discovery option." }, { status: 400 });
      if (!Array.isArray(body.newCandidateIds) || body.newCandidateIds.length > 5000 || body.newCandidateIds.some(id => typeof id !== 'string' || id.length > 300)) {
        return jsonOk({ ok: false, error: "Invalid vocabulary candidate IDs." }, { status: 400 });
      }
      const groups = await getConversationVocabularyGroups(conversationId, body.newCandidateIds, { includeNewSenses: body.includeNewSenses === true, vocabularyModel: body.vocabularyModel, retryUnresolved: body.retryUnresolved === true });
      return jsonOk({ ok: true, groups, unresolvedCount: groups.unresolvedCount ?? 0 });
    } catch (error) { return handleApiError(error); }
  });
}
