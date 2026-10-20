import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamDeepInfraKokoroSpeech } from "@/lib/tts/deepinfra-kokoro/client";

describe("DeepInfra Kokoro streaming response", () => {
  const fetchMock = vi.fn();
  const audio = new Uint8Array([79, 103, 103, 83, 0, 255, 128, 1]);

  beforeEach(() => {
    vi.stubEnv("DEEPINFRA_API_KEY", "test-key");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each(["text/event-stream; charset=utf-8", "audio/ogg", "application/octet-stream"])(
    "preserves binary audio returned as %s", async (contentType) => {
      const response = new Response(audio, { headers: { "Content-Type": contentType } });
      fetchMock.mockResolvedValue(response);

      const result = await streamDeepInfraKokoroSpeech("Hello.", { format: "opus" });

      expect(result.audioStream).toBe(response.body);
      expect(result.contentType).toBe(contentType === "audio/ogg" ? "audio/ogg" : "audio/ogg; codecs=opus");
      expect(new Uint8Array(await new Response(result.audioStream).arrayBuffer())).toEqual(audio);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(true);
    }
  );

  it("still decodes the non-streaming JSON fallback", async () => {
    fetchMock.mockResolvedValue(Response.json({ audio: Buffer.from(audio).toString("base64") }));
    const result = await streamDeepInfraKokoroSpeech("Hello.", { format: "opus" });
    expect(new Uint8Array(await new Response(result.audioStream).arrayBuffer())).toEqual(audio);
  });

  it("uses the playable MPEG content type for MP3 bytes", async () => {
    fetchMock.mockResolvedValue(new Response(audio, { headers: { "Content-Type": "text/event-stream" } }));
    expect((await streamDeepInfraKokoroSpeech("Hello.", { format: "mp3" })).contentType).toBe("audio/mpeg");
  });

  it("does not forward upstream errors as audio", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Unavailable" }, { status: 503 }));
    await expect(streamDeepInfraKokoroSpeech("Hello.")).rejects.toMatchObject({ status: 503 });
  });

  it("rejects a successful JSON response without audio", async () => {
    fetchMock.mockResolvedValue(Response.json({ audio: null }));
    await expect(streamDeepInfraKokoroSpeech("Hello.")).rejects.toMatchObject({ status: 502 });
  });
});
