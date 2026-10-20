import { handleApiError, jsonOk } from "@/lib/api/responses";
import { createFlashcardRetraining } from "@/lib/learning/flashcards";
import { after } from "next/server";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { sourceSessionId?: string; mode?: unknown; vocabularyModel?: unknown };
    if (body.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: 'Invalid vocabulary model.' }, { status: 400 });
    const { cacheWarm, ...practice } = await createFlashcardRetraining(body.sourceSessionId ?? "", body.mode, body.vocabularyModel);
    if (cacheWarm) after(cacheWarm);
    return jsonOk({ ok: true, ...practice }, { status: 201 });
  } catch (error) { return handleApiError(error); }
}
