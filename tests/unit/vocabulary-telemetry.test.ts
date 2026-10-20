import { describe, expect, it, vi } from "vitest";
import { createVocabularyTelemetry } from "@/lib/learning/vocabulary-telemetry";

describe("private vocabulary timing", () => {
  it("records counts and stage failure without exposing returned content or thrown errors", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const telemetry = createVocabularyTelemetry();
      telemetry.count("cache_miss", 3);
      telemetry.count("cache_miss", -1);
      await expect(telemetry.measure("analysis", 3, async () => "private phrase")).resolves.toBe("private phrase");
      await expect(telemetry.measure("recheck", 1, async () => { throw new Error("secret token"); })).rejects.toThrow("secret token");
      telemetry.finish();
      const payload = log.mock.calls[0][1];
      expect(payload).toMatchObject({ counts: { cache_miss: 3 }, stages: {
        analysis: { calls: 1, items: 3, failures: 0 }, recheck: { calls: 1, items: 1, failures: 1 }
      } });
      expect(payload.traceId).toMatch(/^[\da-f-]{36}$/);
      expect(payload.totalMs).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(payload)).not.toMatch(/private phrase|secret token/);
    } finally { log.mockRestore(); }
  });
});

it("isolates concurrent requests and attaches safe timing headers to success and handled errors", async () => {
  const { withVocabularyTelemetry, currentVocabularyTelemetry } = await import("@/lib/learning/vocabulary-telemetry");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const requests = [2, 7].map(count => withVocabularyTelemetry(async () => {
      const telemetry = currentVocabularyTelemetry()!;
      telemetry.count("cache_miss", count);
      await telemetry.measure("verify", count, async () => { await Promise.resolve(); });
      expect(currentVocabularyTelemetry()).toBe(telemetry);
      return new Response("private content", { status: count === 2 ? 200 : 503 });
    }));
    const [success, failure] = await Promise.all(requests);
    expect(success.status).toBe(200); expect(failure.status).toBe(503);
    expect(success.headers.get("X-Vocabulary-Trace")).not.toBe(failure.headers.get("X-Vocabulary-Trace"));
    for (const response of [success, failure]) {
      expect(response.headers.get("Server-Timing")).toMatch(/^vocabulary_total;dur=\d+, vocabulary_verify;dur=\d+$/);
      expect([...response.headers.values()].join(" ")).not.toContain("private content");
    }
    expect(log.mock.calls.map(call => call[1].counts.cache_miss).sort()).toEqual([2, 7]);
    expect(currentVocabularyTelemetry()).toBeUndefined();
  } finally { log.mockRestore(); }
});

it("preserves an unhandled exception and completes its trace", async () => {
  const { withVocabularyTelemetry, currentVocabularyTelemetry } = await import("@/lib/learning/vocabulary-telemetry");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const error = new Error("private provider message");
    await expect(withVocabularyTelemetry(async () => { throw error; })).rejects.toBe(error);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private provider message");
    expect(currentVocabularyTelemetry()).toBeUndefined();
  } finally { log.mockRestore(); }
});
