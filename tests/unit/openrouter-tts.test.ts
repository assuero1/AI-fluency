import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getOpenRouterTTSConfig, OPENROUTER_KOKORO, OPENROUTER_GEMINI_TTS, OPENROUTER_GROK_TTS } from "@/lib/tts/openrouter/config";
import { pcmToWav } from "@/lib/tts/openrouter/audio";
import { OpenRouterTTSProvider } from "@/lib/tts/openrouter/provider";
import { getActiveTTSProvider } from "@/lib/tts/factory";
import { createAudioId, getOrCreateCachedSpeech } from "@/lib/kokoro/cache";
import { prepareTransientSpeech, streamTransientSpeech } from "@/lib/kokoro/transient-stream";
import { POST as captioned } from "@/app/api/voice/captioned/route";

const audio = Buffer.from("ID3\0\0\0\0test-audio");
const speechResponse = () => new Response(audio, { headers: { "content-type": "audio/mpeg", "x-generation-id": "tts-test" } });
const pcm = Buffer.from([0, 0, 1, 0, 255, 127, 0, 128]);
const geminiResponse = () => new Response(pcm, { headers: { "content-type": "audio/pcm;rate=24000;channels=1", "x-generation-id": "tts-test" } });
const provider = new OpenRouterTTSProvider();
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(() => {
  for (const name of ["OPENROUTER_TTS_API_KEY", "OPENROUTER_TTS_BASE_URL", "OPENROUTER_TTS_MODEL", "OPENROUTER_TTS_FALLBACK_MODELS", "OPENROUTER_TTS_DEEPINFRA_FALLBACK", "OPENROUTER_TTS_PROVIDERS", "OPENROUTER_TTS_TIMEOUT_MS", "OPENROUTER_TTS_GEMINI_VOICE", "OPENROUTER_TTS_GEMINI_INSTRUCTIONS", "OPENROUTER_TTS_GROK_VOICE", "DEEPINFRA_KOKORO_OPENROUTER_FALLBACK"]) vi.stubEnv(name, "");
  vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
  vi.stubEnv("TTS_PROVIDER", "openrouter");
  vi.stubEnv("DEEPINFRA_API_KEY", "test-deepinfra-key");
  vi.stubEnv("DEEPINFRA_BASE_URL", "https://api.deepinfra.com");
  vi.stubEnv("DEEPINFRA_KOKORO_MODEL", "hexgrad/Kokoro-82M");
  vi.stubEnv("DEEPINFRA_KOKORO_DEFAULT_VOICE", "af_heart");
  vi.stubEnv("DEEPINFRA_KOKORO_VOICE_EN", "af_heart");
  vi.stubEnv("DEEPINFRA_KOKORO_VOICE_PT", "pf_dora");
  vi.stubEnv("DEEPINFRA_KOKORO_TAIL_LANGS", "pt,es,fr,it");
  vi.stubEnv("DEEPINFRA_KOKORO_SPEED", "1.08");
  vi.stubEnv("DEEPINFRA_KOKORO_SERVICE_TIER", "default");
  vi.stubEnv("ENCRYPTION_SECRET", "openrouter-tts-test-encryption-secret");
  vi.stubEnv("AUDIO_DELIVERY_MODE", "transient-stream");
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("OpenRouter speech configuration and delivery", () => {
  it("selects the new adapter without changing direct Kokoro", () => {
    expect(getActiveTTSProvider().type).toBe("openrouter");
    vi.stubEnv("TTS_PROVIDER", "deepinfra-kokoro");
    expect(getActiveTTSProvider().type).toBe("deepinfra-kokoro");
  });
  it("uses dedicated TTS credentials and ignores chat provider restrictions", async () => {
    vi.stubEnv("OPENROUTER_TTS_API_KEY", "tts-only-secret");
    vi.stubEnv("OPENROUTER_PROVIDERS", "deepinfra");
    fetcher.mockResolvedValueOnce(speechResponse());
    await provider.synthesizeSpeech("Hello.");
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer tts-only-secret");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).not.toHaveProperty("provider");
  });
  it.each([
    ["OPENROUTER_TTS_MODEL", "unknown/model"],
    ["OPENROUTER_TTS_FALLBACK_MODELS", `${OPENROUTER_GEMINI_TTS},`],
    ["OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_KOKORO],
    ["OPENROUTER_TTS_DEEPINFRA_FALLBACK", "yes"],
    ["OPENROUTER_TTS_PROVIDERS", "deepinfra"],
    ["OPENROUTER_TTS_TIMEOUT_MS", "20000"]
  ])("rejects invalid or unenforceable %s", (name, value) => {
    vi.stubEnv(name, value); expect(() => getOpenRouterTTSConfig()).toThrow();
  });
  it("keeps Kokoro language voice, tail pause and speed in the OpenRouter request", async () => {
    fetcher.mockResolvedValueOnce(speechResponse());
    const result = await provider.synthesizeSpeech("Olá.", { languageCode: "pt" });
    expect(fetcher.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/audio/speech");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ model: OPENROUTER_KOKORO, input: "Olá. ...", voice: "pf_dora", response_format: "mp3", speed: 1.08 });
    expect(result.audioBuffer).toEqual(audio);
    expect(result).toMatchObject({ api: "openrouter", model: OPENROUTER_KOKORO, fallbackUsed: false, requestId: "tts-test", words: [] });
  });
  it("uses Gemini voice/instructions and omits Kokoro tail pause and speed", async () => {
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GEMINI_TTS);
    vi.stubEnv("OPENROUTER_TTS_GEMINI_INSTRUCTIONS", "Warm and clear.");
    fetcher.mockResolvedValueOnce(geminiResponse());
    await provider.synthesizeSpeech("Olá.", { languageCode: "pt" });
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ model: OPENROUTER_GEMINI_TTS, input: "Olá.", voice: "Kore", response_format: "pcm", instructions: "Warm and clear." });
  });
  it.each([408, 425, 429, 500, 503])("falls back to Gemini on %s with its own voice", async (status) => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockResolvedValueOnce(new Response("upstream failed", { status })).mockResolvedValueOnce(geminiResponse());
    const result = await provider.synthesizeSpeech("Olá.", { languageCode: "pt", voice: "pf_dora" });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ model: OPENROUTER_GEMINI_TTS, input: "Olá.", voice: "Kore", response_format: "pcm" });
    expect(result).toMatchObject({ voice: "Kore", model: OPENROUTER_GEMINI_TTS, fallbackUsed: true, outputFormat: "wav", contentType: "audio/wav" });
  });
  it("allows the reverse model sequence in environment variables", async () => {
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GEMINI_TTS);
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_KOKORO);
    fetcher.mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(speechResponse());
    const result = await provider.synthesizeSpeech("Olá.", { languageCode: "pt" });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ model: OPENROUTER_KOKORO, voice: "pf_dora", speed: 1.08, input: "Olá. ..." });
    expect(result.model).toBe(OPENROUTER_KOKORO);
  });
  it("uses direct DeepInfra only when explicitly enabled after exhausting OpenRouter models", async () => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    vi.stubEnv("OPENROUTER_TTS_DEEPINFRA_FALLBACK", "true");
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(speechResponse());
    const result = await provider.synthesizeSpeech("Olá.", { languageCode: "pt", voice: "pf_dora" });
    expect(fetcher.mock.calls[2][0]).toBe("https://api.deepinfra.com/v1/inference/hexgrad/Kokoro-82M");
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ text: "Olá. ...", preset_voice: ["pf_dora"], output_format: "mp3", speed: 1.08 });
    expect(result).toMatchObject({ api: "deepinfra", model: "hexgrad/Kokoro-82M", fallbackUsed: true });
  });
  it("reports the actual fallback in the connection test", async () => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(geminiResponse());
    expect(await provider.testConnection()).toMatchObject({ model: OPENROUTER_GEMINI_TTS, api: "openrouter", fallbackUsed: true });
  });
  it.each([400, 401, 403, 404, 413])("does not hide configuration/auth/input failures (%s) with a fallback", async (status) => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockResolvedValueOnce(new Response("private prompt", { status }));
    await expect(provider.synthesizeSpeech("Hello.")).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private prompt");
  });
  it("does not fall back when disabled", async () => {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(provider.synthesizeSpeech("Hello.")).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([new DOMException("timeout", "TimeoutError"), new TypeError("network")])("falls back on timeout/network errors", async (error) => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockRejectedValueOnce(error).mockResolvedValueOnce(geminiResponse());
    expect((await provider.synthesizeSpeech("Hello.")).fallbackUsed).toBe(true);
  });
  it.each([
    () => new Response(null, { headers: { "content-type": "audio/mpeg" } }),
    () => new Response("corrupted", { headers: { "content-type": "audio/mpeg" } }),
    () => new Response(audio, { headers: { "content-type": "audio/pcm" } })
  ])("falls back before playback on empty, corrupt or wrong-format audio", async (response) => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockResolvedValueOnce(response()).mockResolvedValueOnce(geminiResponse());
    expect((await provider.synthesizeSpeech("Hello.")).model).toBe(OPENROUTER_GEMINI_TTS);
  });
  it("propagates failure after exhausting the chain", async () => {
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    fetcher.mockResolvedValue(new Response(null, { status: 503 }));
    await expect(provider.synthesizeSpeech("Hello.")).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects invalid input before contacting any service", async () => {
    await expect(provider.synthesizeSpeech(" ")).rejects.toMatchObject({ status: 400 });
    await expect(provider.synthesizeSpeech("Hello.", { voice: "Kore" })).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("separates cache keys by model and fallback configuration", () => {
    const id = () => createAudioId("Hello.", "af_heart", "mp3", 1, "openrouter", "en");
    const original = id();
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GEMINI_TTS);
    expect(id()).not.toBe(original);
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_KOKORO);
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    expect(id()).not.toBe(original);
  });
  it("briefly reuses a fallback file but retries the primary after recovery", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "talkito-tts-cache-test-"));
    vi.stubEnv("AUDIO_CACHE_DIR", dir);
    vi.stubEnv("OPENROUTER_TTS_FALLBACK_MODELS", OPENROUTER_GEMINI_TTS);
    const now = Date.now();
    try {
      fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(geminiResponse());
      expect((await getOrCreateCachedSpeech("Hello.", { languageCode: "en" })).voice).toBe("Kore");
      expect((await getOrCreateCachedSpeech("Hello.", { languageCode: "en" })).cached).toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(2);
      vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
      fetcher.mockResolvedValueOnce(speechResponse());
      expect((await getOrCreateCachedSpeech("Hello.", { languageCode: "en" })).voice).toBe("af_heart");
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it("preserves the captioned endpoint and encrypted transient playback contract", async () => {
    const response = await captioned(new Request("http://localhost/api/voice/captioned", {
      method: "POST", body: JSON.stringify({ text: "Hello.", languageCode: "en" })
    }));
    const prepared = await response.json();
    expect(prepared).toMatchObject({ ok: true, words: [], outputFormat: "mp3" });
    expect(prepared.audioUrl).not.toContain("Hello");
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(speechResponse());
    const delivered = await streamTransientSpeech(prepared.audioUrl.split("/").at(-1));
    expect(delivered.contentType).toBe("audio/mpeg");
    expect(Buffer.from(await new Response(delivered.audioStream).arrayBuffer())).toEqual(audio);
  });
  it("rejects stale transient links when the model changes", async () => {
    const speech = prepareTransientSpeech("Hello.");
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GEMINI_TTS);
    await expect(streamTransientSpeech(speech.audioUrl.split("/").at(-1)!)).rejects.toMatchObject({ status: 409 });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Gemini PCM delivery", () => {
  it("wraps samples in a playable 16-bit WAV without changing them", () => {
    const wav = pcmToWav(pcm, "audio/pcm;rate=24000;channels=1");
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44)).toEqual(pcm);
  });
  it.each([Buffer.alloc(0), Buffer.from([1])])("rejects incomplete PCM frames", (data) => {
    expect(() => pcmToWav(data, "audio/pcm")).toThrow();
  });
  it("preserves stereo sample rate parameters", () => {
    const wav = pcmToWav(pcm, "audio/pcm;rate=48000;channels=2");
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(28)).toBe(192000);
  });
  it("delivers WAV through encrypted playback when Gemini is primary", async () => {
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GEMINI_TTS);
    const prepared = prepareTransientSpeech("Hello.");
    expect(prepared.outputFormat).toBe("wav");
    fetcher.mockResolvedValueOnce(geminiResponse());
    const delivered = await streamTransientSpeech(prepared.audioUrl.split("/").at(-1)!);
    expect(delivered.contentType).toBe("audio/wav");
    const wav = Buffer.from(await new Response(delivered.audioStream).arrayBuffer());
    expect(wav.subarray(44)).toEqual(pcm);
  });
});

describe("DeepInfra primary with Grok fallback", () => {
  beforeEach(() => {
    vi.stubEnv("TTS_PROVIDER", "deepinfra-kokoro");
    vi.stubEnv("DEEPINFRA_KOKORO_OUTPUT_FORMAT", "opus");
    vi.stubEnv("DEEPINFRA_KOKORO_OPENROUTER_FALLBACK", "true");
    vi.stubEnv("OPENROUTER_TTS_MODEL", OPENROUTER_GROK_TTS);
  });
  it("preserves the direct Kokoro transport and avoids OpenRouter when healthy", async () => {
    fetcher.mockResolvedValueOnce(new Response(audio, { headers: { "content-type": "audio/ogg" } }));
    const result = await getActiveTTSProvider().synthesizeSpeech("Olá.", { languageCode: "pt" });
    expect(result).toMatchObject({ api: "deepinfra", fallbackUsed: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ preset_voice: ["pf_dora"], output_format: "opus", text: "Olá. ..." });
  });
  it("falls back to Grok MP3 without leaking Kokoro voice, speed or terminal pause", async () => {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(speechResponse());
    const result = await getActiveTTSProvider().synthesizeSpeech("Olá.", { voice: "pf_dora", format: "opus", languageCode: "pt" });
    expect(result).toMatchObject({ api: "openrouter", model: OPENROUTER_GROK_TTS, fallbackUsed: true, contentType: "audio/mpeg" });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ model: OPENROUTER_GROK_TTS, input: "Olá.", voice: "eve", response_format: "mp3" });
  });
  it.each([400, 401, 403, 413])("does not hide a primary %s error", async (status) => {
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    await expect(getActiveTTSProvider().synthesizeSpeech("Olá.")).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reports the actual fallback from the connection test", async () => {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(speechResponse());
    expect(await getActiveTTSProvider().testConnection()).toMatchObject({ provider: "deepinfra-kokoro", model: OPENROUTER_GROK_TTS, api: "openrouter", fallbackUsed: true });
  });
  it("does not retry DeepInfra after the OpenRouter fallback fails", async () => {
    vi.stubEnv("OPENROUTER_TTS_DEEPINFRA_FALLBACK", "true");
    fetcher.mockResolvedValue(new Response(null, { status: 503 }));
    await expect(getActiveTTSProvider().synthesizeSpeech("Olá.")).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("delivers the fallback MIME through the existing transient playback route", async () => {
    const speech = prepareTransientSpeech("Olá.", { languageCode: "pt", voice: "pf_dora" });
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(speechResponse());
    const delivered = await streamTransientSpeech(speech.audioUrl.split("/").at(-1)!);
    expect(delivered.contentType).toBe("audio/mpeg");
    expect(Buffer.from(await new Response(delivered.audioStream).arrayBuffer())).toEqual(audio);
  });
  it("invalidates cached and transient audio when fallback policy changes", async () => {
    const speech = prepareTransientSpeech("Olá.");
    const id = createAudioId("Olá.", "pf_dora", "opus", 1.08, "deepinfra-kokoro", "pt");
    vi.stubEnv("OPENROUTER_TTS_GROK_VOICE", "ara");
    expect(createAudioId("Olá.", "pf_dora", "opus", 1.08, "deepinfra-kokoro", "pt")).not.toBe(id);
    await expect(streamTransientSpeech(speech.audioUrl.split("/").at(-1)!)).rejects.toMatchObject({ status: 409 });
  });
});
