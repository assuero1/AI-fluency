import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const streamSpeech = vi.fn();
const synthesizeSpeech = vi.fn();

vi.mock("@/lib/tts/factory", () => ({
  getActiveTTSProvider: () => ({
    type: "deepinfra-kokoro",
    getSynthesisConfig: () => ({
      defaultVoice: "af_heart",
      outputFormat: "opus",
      speed: 1.08,
      allowedVoices: ["af_heart"],
      allowedFormats: ["opus"]
    }),
    streamSpeech,
    synthesizeSpeech
  })
}));

import { prepareTransientSpeech, streamTransientSpeech, usesTransientAudioDelivery } from "@/lib/kokoro/transient-stream";

describe("transient Vercel audio delivery", () => {
  beforeEach(() => {
    vi.stubEnv("ENCRYPTION_SECRET", "test-encryption-secret-that-is-long-enough");
    vi.stubEnv("AUDIO_DELIVERY_MODE", "transient-stream");
    streamSpeech.mockReset();
    synthesizeSpeech.mockReset();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("seals a playback request instead of exposing its text in the URL", () => {
    const result = prepareTransientSpeech("Private learner reply.", { voice: "af_heart", format: "opus", speed: 1.08, languageCode: "en" });

    expect(result.audioUrl).toMatch(/^\/api\/voice\/stream\/[A-Za-z0-9_-]+$/);
    expect(result.audioUrl).not.toContain("Private learner reply");
    expect(result.words).toEqual([]);
    expect(result.cached).toBe(false);
  });

  it("delivers every byte of complete synthesis, including the tail, without upstream streaming", async () => {
    const audio = Buffer.from([79, 103, 103, 83, 0, 255, 128, 7, 9]);
    synthesizeSpeech.mockResolvedValue({
      ok: true,
      audioBuffer: audio,
      contentType: "audio/ogg; codecs=opus",
      outputFormat: "opus",
      voice: "af_heart"
    });
    const result = prepareTransientSpeech("Hello there.", { voice: "af_heart", format: "opus", speed: 1.08, languageCode: "en" });
    const token = result.audioUrl.split("/").at(-1)!;

    const delivered = await streamTransientSpeech(token);

    expect(synthesizeSpeech).toHaveBeenCalledWith("Hello there.", expect.objectContaining({
      voice: "af_heart", format: "opus", speed: 1.08, languageCode: "en"
    }));
    expect(streamSpeech).not.toHaveBeenCalled();
    expect(Buffer.from(await new Response(delivered.audioStream).arrayBuffer())).toEqual(audio);
    expect(delivered.contentType).toBe("audio/ogg; codecs=opus");
  });

  it("propagates synthesis failures instead of returning partial audio", async () => {
    synthesizeSpeech.mockRejectedValue(new Error("Upstream unavailable"));
    const speech = prepareTransientSpeech("Hello.");
    await expect(streamTransientSpeech(speech.audioUrl.split("/").at(-1)!)).rejects.toThrow("Upstream unavailable");
    expect(streamSpeech).not.toHaveBeenCalled();
  });

  it("rejects a modified token", async () => {
    const result = prepareTransientSpeech("Hello there.", { voice: "af_heart", format: "opus", speed: 1.08 });
    const token = `${result.audioUrl.split("/").at(-1)}x`;

    await expect(streamTransientSpeech(token)).rejects.toThrow("Link de áudio inválido.");
  });

  it("only enables the mode explicitly", () => {
    expect(usesTransientAudioDelivery()).toBe(true);
    vi.stubEnv("AUDIO_DELIVERY_MODE", "");
    expect(usesTransientAudioDelivery()).toBe(false);
  });
});
