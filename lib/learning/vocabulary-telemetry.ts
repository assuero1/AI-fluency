import "server-only";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type VocabularyStage = "analysis" | "repair" | "verify" | "recheck" | "cache_read" | "cache_write";
export type VocabularyMetric = "memory_hit" | "stored_hit" | "cache_miss" | "fallback" | "valid" | "invalid" | "uncertain" | "missing_translation" | "analysis_unavailable" | "analysis_parse_failure" | "repair_unavailable" | "repair_parse_failure" | "canonical_repair";
const requestTelemetry = new AsyncLocalStorage<VocabularyTelemetry>();

export function currentVocabularyTelemetry() { return requestTelemetry.getStore(); }

/** No caller strings, content hashes, errors, user or conversation IDs enter logs. */
export function createVocabularyTelemetry() {
  const traceId = randomUUID();
  const started = performance.now();
  const counts: Partial<Record<VocabularyMetric, number>> = {};
  const stages: Partial<Record<VocabularyStage, { calls: number; items: number; durationMs: number; failures: number }>> = {};
  return {
    count(metric: VocabularyMetric, count = 1) {
      if (Number.isSafeInteger(count) && count >= 0) counts[metric] = (counts[metric] ?? 0) + count;
    },
    async measure<T>(stage: VocabularyStage, items: number, work: () => Promise<T>): Promise<T> {
      const record = stages[stage] ??= { calls: 0, items: 0, durationMs: 0, failures: 0 };
      record.calls++;
      record.items += Math.max(0, Number.isSafeInteger(items) ? items : 0);
      const begin = performance.now();
      try { return await work(); }
      catch (error) { record.failures++; throw error; }
      finally { record.durationMs += Math.max(0, Math.round(performance.now() - begin)); }
    },
    finish() {
      // Aggregate stage times may overlap under concurrency; total is wall time.
      console.info("[vocabulary-timing]", { traceId, totalMs: Math.max(0, Math.round(performance.now() - started)), counts, stages });
    },
    headers() {
      return {
        "X-Vocabulary-Trace": traceId,
        "Server-Timing": [`vocabulary_total;dur=${Math.max(0, Math.round(performance.now() - started))}`,
          ...Object.entries(stages).map(([stage, value]) => `vocabulary_${stage};dur=${value.durationMs}`)].join(", ")
      };
    }
  };
}

export type VocabularyTelemetry = ReturnType<typeof createVocabularyTelemetry>;

export async function withVocabularyTelemetry(work: () => Promise<Response>): Promise<Response> {
  const telemetry = createVocabularyTelemetry();
  return requestTelemetry.run(telemetry, async () => {
    try {
      const response = await work();
      for (const [key, value] of Object.entries(telemetry.headers())) response.headers.set(key, value);
      return response;
    } finally { telemetry.finish(); }
  });
}
