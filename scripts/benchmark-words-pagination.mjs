import { performance } from 'node:perf_hooks';

const sizes = [45, 1_000, 10_000];
const iterationsBySize = new Map([[45, 1_000], [1_000, 250], [10_000, 50]]);

function percentile(values, quantile) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantile))];
}

function createWords(size) {
  return Array.from({ length: size }, (_, index) => ({
    id: `word-${index}`,
    displayText: `word ${index}`,
    lemma: `word ${index}`,
    translation: `palavra ${index}`,
    firstUsedAt: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
    lastUsedAt: new Date(1_710_000_000_000 + index * 1_000).toISOString(),
    totalUses: index % 9,
    correctionCount: index % 5 === 0 ? 1 : 0,
    reviewState: index % 4 === 0 ? 'review' : index % 3 === 0 ? 'learning' : 'new',
    strengthLevel: index % 7 === 0 ? 'strong' : 'learning',
    needsReview: index % 4 === 0,
  }));
}

function runSample(source) {
  const serviceStart = performance.now();
  const visible = source
    .map((word) => ({ ...word }))
    .filter((word) => word.displayText.includes('word'))
    .sort((left, right) => Date.parse(right.lastUsedAt) - Date.parse(left.lastUsedAt));
  const summary = source.reduce((result, word) => ({
    totalWords: result.totalWords + 1,
    totalUses: result.totalUses + word.totalUses,
    toReview: result.toReview + Number(word.needsReview),
  }), { totalWords: 0, totalUses: 0, toReview: 0 });
  const serviceMs = performance.now() - serviceStart;

  const serializeStart = performance.now();
  const body = JSON.stringify({ ok: true, words: visible.slice(0, 20), page: 1, totalPages: Math.max(1, Math.ceil(visible.length / 20)), totalFiltered: visible.length, summary });
  const serializeMs = performance.now() - serializeStart;
  const parseStart = performance.now();
  JSON.parse(body);
  const parseMs = performance.now() - parseStart;
  return { serviceMs, serializeMs, parseMs, responseBytes: Buffer.byteLength(body) };
}

const results = sizes.map((size) => {
  const source = createWords(size);
  for (let warmup = 0; warmup < 10; warmup += 1) runSample(source);
  const samples = Array.from({ length: iterationsBySize.get(size) }, () => runSample(source));
  return {
    sourceWordsScanned: size,
    transferredWords: 20,
    iterations: samples.length,
    responseBytes: samples[0].responseBytes,
    serviceScanMs: { p50: percentile(samples.map((sample) => sample.serviceMs), 0.5), p95: percentile(samples.map((sample) => sample.serviceMs), 0.95) },
    serializeMs: { p50: percentile(samples.map((sample) => sample.serializeMs), 0.5), p95: percentile(samples.map((sample) => sample.serializeMs), 0.95) },
    clientParseMs: { p50: percentile(samples.map((sample) => sample.parseMs), 0.5), p95: percentile(samples.map((sample) => sample.parseMs), 0.95) },
  };
});

console.log(JSON.stringify({
  benchmark: 'words-pagination-synthetic',
  note: 'In-memory synthetic scan/map/filter/sort/aggregate; excludes Teable, authentication, network, React Native render and device scheduling.',
  results,
}, null, 2));
