import { handleApiError, jsonOk } from "@/lib/api/responses";
import { saveSelectedVocabulary } from "@/lib/learning/vocabulary-selection";

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await params;
    const body = await request.json() as { candidateIds?: unknown; vocabularyModel?: unknown };
    if (body.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: "Invalid vocabulary model." }, { status: 400 });
    const candidateIds = Array.isArray(body.candidateIds) ? body.candidateIds.filter((id): id is string => typeof id === "string") : [];
    return jsonOk({ ok: true, ...(await saveSelectedVocabulary(conversationId, candidateIds, { vocabularyModel: body.vocabularyModel })) });
  } catch (error) {
    return handleApiError(error);
  }
}
