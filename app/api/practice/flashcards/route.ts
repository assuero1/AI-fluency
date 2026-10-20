import { handleApiError, jsonOk } from "@/lib/api/responses";
import { createFlashcardPractice, getActiveFlashcardPractice, getDailyQueueSummary } from "@/lib/learning/flashcards";
import { after } from "next/server";

export async function GET() {
  try {
    const [activeSession, dailyQueue] = await Promise.all([getActiveFlashcardPractice(), getDailyQueueSummary()]);
    return jsonOk({ ok: true, activeSession, dailyQueue });
  } catch (error) { return handleApiError(error); }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { criterion?: unknown; count?: unknown; queueKind?: unknown; wordIds?: unknown; vocabularyModel?: unknown };
    if (body.vocabularyModel !== undefined && body.vocabularyModel !== 'surface-v1') return jsonOk({ ok: false, error: 'Invalid vocabulary model.' }, { status: 400 });
    const { cacheWarm, ...practice } = await createFlashcardPractice({ ...body, vocabularyModel: body.vocabularyModel });
    if (cacheWarm) after(cacheWarm);
    return jsonOk({ ok: true, ...practice }, { status: 201 });
  } catch (error) { return handleApiError(error); }
}
