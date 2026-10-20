import { handleApiError } from "@/lib/api/responses";
import { getWordsData, normalizeWordFilter } from "@/lib/learning/words";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const filter = normalizeWordFilter(searchParams.get("filter") ?? undefined);
    const rawPage = searchParams.get("page");
    const numericPage = Number(rawPage);
    const page = rawPage === null
      ? undefined
      : Number.isFinite(numericPage) ? Math.max(1, Math.floor(numericPage)) : 1;
    const serviceStarted = performance.now();
    const data = await getWordsData(filter, searchParams.get("q") ?? "", page);
    const serviceMs = performance.now() - serviceStarted;
    const serializationStarted = performance.now();
    const body = JSON.stringify({ ok: true, ...data });
    const serializationMs = performance.now() - serializationStarted;
    const responseBytes = new TextEncoder().encode(body).byteLength;

    console.info(JSON.stringify({
      event: "words_api_response",
      mode: page === undefined ? "legacy" : "paginated",
      page: data.page,
      returnedWords: data.words.length,
      totalFiltered: data.totalFiltered,
      serviceMs: Number(serviceMs.toFixed(1)),
      serializationMs: Number(serializationMs.toFixed(1)),
      responseBytes
    }));

    return new Response(body, {
      headers: {
        "Content-Length": String(responseBytes),
        "Content-Type": "application/json; charset=utf-8",
        "Server-Timing": `words_service;dur=${serviceMs.toFixed(1)}, words_serialize;dur=${serializationMs.toFixed(1)}`
      }
    });
  } catch (error) {
    return handleApiError(error);
  }
}
