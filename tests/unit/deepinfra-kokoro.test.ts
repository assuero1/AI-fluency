import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDeepInfraKokoroPayload } from "@/lib/tts/deepinfra-kokoro/client";

describe("DeepInfra Kokoro native inference contract", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends the selected language voice with the native Kokoro field names", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_PT", "pf_dora");
    vi.stubEnv("DEEPINFRA_KOKORO_OUTPUT_FORMAT", "opus");
    vi.stubEnv("DEEPINFRA_KOKORO_SPEED", "1");
    vi.stubEnv("DEEPINFRA_KOKORO_SERVICE_TIER", "priority");

    expect(buildDeepInfraKokoroPayload(" Olá, tudo bem? ", { languageCode: "pt-BR" })).toEqual({
      text: "Olá, tudo bem? ...",
      preset_voice: ["pf_dora"],
      output_format: "opus",
      speed: 1,
      service_tier: "priority"
    });
  });

  it("ensures a terminal period before the tail pause for bare words that truncate", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_ES", "ef_dora");
    expect(buildDeepInfraKokoroPayload("práctica", { languageCode: "es" }).text).toBe("práctica. ...");
  });

  it("appends only the tail pause to sentences that already end with terminal punctuation", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_ES", "ef_dora");
    expect(buildDeepInfraKokoroPayload("Quiero practicar.", { languageCode: "es" }).text).toBe("Quiero practicar. ...");
    expect(buildDeepInfraKokoroPayload("¿Listo?", { languageCode: "es" }).text).toBe("¿Listo? ...");
  });

  it("turns clause delimiters into a full stop so the final phoneme completes", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_PT", "pf_dora");
    expect(buildDeepInfraKokoroPayload("praticar, ", { languageCode: "pt" }).text).toBe("praticar. ...");
  });

  it("does not append a second tail pause when the text already ends with an ellipsis", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_ES", "ef_dora");
    expect(buildDeepInfraKokoroPayload("Aguarde...", { languageCode: "es" }).text).toBe("Aguarde...");
    expect(buildDeepInfraKokoroPayload("Aguarde…", { languageCode: "es" }).text).toBe("Aguarde…");
  });

  it("keeps af_heart voices (en and default fallback) without the tail pause", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_EN", "af_heart");
    expect(buildDeepInfraKokoroPayload("practice.", { languageCode: "en" }).text).toBe("practice.");
    expect(buildDeepInfraKokoroPayload("練習しましょう", { languageCode: "ja" }).text).toBe("練習しましょう");
  });

  it("honors DEEPINFRA_KOKORO_TAIL_LANGS overrides including disabling it", () => {
    vi.stubEnv("DEEPINFRA_KOKORO_TAIL_LANGS", "en,es");
    vi.stubEnv("DEEPINFRA_KOKORO_VOICE_EN", "af_heart");
    expect(buildDeepInfraKokoroPayload("practice", { languageCode: "en" }).text).toBe("practice. ...");
    expect(buildDeepInfraKokoroPayload("práctica", { languageCode: "pt" }).text).toBe("práctica");

    vi.stubEnv("DEEPINFRA_KOKORO_TAIL_LANGS", "none");
    expect(buildDeepInfraKokoroPayload("práctica", { languageCode: "es" }).text).toBe("práctica");
  });
});
