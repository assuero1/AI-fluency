import { resolveAuxiliaryNativeLanguage } from '@/lib/learning/language-context';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { explainSelection } from "@/lib/learning/selection-explanation";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { text?: string; language?: string; context?: string; conversationId?: unknown; messageId?: unknown };
    const nativeLanguageCode = await resolveAuxiliaryNativeLanguage(request, body);
    return jsonOk({ ok: true, explanation: await explainSelection(body.text ?? "", body.language ?? "auto", body.context ?? "", nativeLanguageCode) });
  } catch (error) { return handleApiError(error); }
}
