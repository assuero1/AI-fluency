import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getOrCreateCachedSpeech } from "@/lib/kokoro/cache";
import { prepareTransientSpeech, usesTransientAudioDelivery } from "@/lib/kokoro/transient-stream";
import { getActiveTTSProvider } from "@/lib/tts/factory";
import { normalizeSpeechLanguage } from "@/lib/kokoro/voices";

const supportedLanguages = new Set(["en", "es", "fr", "it", "pt", "ja", "zh", "hi"]);

export async function POST(request: Request) {
  const started = performance.now();
  try {
    const body = (await request.json()) as { text?: string; languageCode?: string; format?: string; voice?: string };
    const provider = getActiveTTSProvider();
    const requestedLanguage = normalizeSpeechLanguage(body.languageCode);
    const speechLanguage = supportedLanguages.has(requestedLanguage) ? requestedLanguage : "en";
    const voice = body.voice || provider.resolveVoice(speechLanguage);
    const format = body.format || provider.getOutputFormat();
    const speed = provider.getSpeed();
    // Síntese síncrona: a audioUrl só é devolvida depois do arquivo persistido
    // em cache. O fluxo anterior (pending + streaming no GET) derrubava o player
    // para a voz do dispositivo com "Audio fetch failed: 404" sempre que o GET
    // chegava depois do pending expirar ou concorria com outro GET do mesmo id.
    const options = {
      voice,
      format,
      speed,
      languageCode: speechLanguage
    };
    const result = usesTransientAudioDelivery()
      ? prepareTransientSpeech(body.text ?? "", options)
      : await getOrCreateCachedSpeech(body.text ?? "", options);

    return jsonOk({ ok: true, languageCode: speechLanguage, ...result }, {
      headers: { "Server-Timing": `speech;dur=${(performance.now() - started).toFixed(1)};desc="${result.cached ? "cache-hit" : "generated"}"` }
    });
  } catch (error) {
    return handleApiError(error);
  }
}
