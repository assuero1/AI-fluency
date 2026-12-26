import { handleApiError } from "@/lib/api/responses";
import { streamTransientSpeech } from "@/lib/kokoro/transient-stream";

export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const result = await streamTransientSpeech(token);
    return new Response(result.audioStream, {
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `inline; filename="talkito.${result.outputFormat}"`,
        "Cache-Control": "private, max-age=300"
      }
    });
  } catch (error) {
    return handleApiError(error);
  }
}
