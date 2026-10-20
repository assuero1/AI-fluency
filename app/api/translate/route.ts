import { resolveAuxiliaryNativeLanguage } from '@/lib/learning/language-context';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { translateText } from "@/lib/learning/translation";

const supportedSourceLanguages = new Set(["en", "es", "fr", "it", "pt", "ja", "zh", "hi"]);

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { text?: string; sourceLanguage?: string; conversationId?: unknown; messageId?: unknown };
    const sourceLanguage = body.sourceLanguage?.trim().toLowerCase().split(/[-_]/)[0] ?? "auto";
    const nativeLanguageCode = await resolveAuxiliaryNativeLanguage(request, body);
    const result = await translateText(
      body.text ?? "",
      supportedSourceLanguages.has(sourceLanguage) ? sourceLanguage : "auto",
      nativeLanguageCode
    );
    return jsonOk({ ok: true, targetLanguage: nativeLanguageCode, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
