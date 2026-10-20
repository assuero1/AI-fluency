// Offline consistency checker: never loads credentials, env, SDKs or remote resources.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = path.resolve('docs/verification/auditoria-integral/evidencias/rodada05-mobile');
let runId;
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const manifestName = fs.existsSync(path.join(dir, 'primary-fixture-manifest.json')) ? 'primary-fixture-manifest.json' : 'fixture-manifest.json';
const manifest = read(manifestName);
runId = manifest.runId;
assert.match(runId, /^mobile-round05-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
assert.equal(manifest.projectRef, 'wrxnyfjqpniaucjdkobc');
assert.equal(manifest.ready, true);
assert.ok(['pending', 'passed'].includes(manifest.cleanup), 'Unexpected cleanup state');
if (manifest.cleanup === 'passed') assert.ok(Number.isFinite(Date.parse(manifest.cleanedAt)), 'Cleanup passed requires cleanedAt');
const baseline = read('baseline.json');
assert.equal(baseline.runId, runId);
assert.equal(baseline.user.id, manifest.userId);
assert.equal(baseline.user.auth_user_id, manifest.authId);
for (const name of ['conversations', 'messages', 'corrections', 'practice_sessions', 'daily_feedbacks']) assert.equal(baseline.tables[name].count, 0, `Nonempty baseline ${name}`);
assert.equal(baseline.tables.words.count, 1);
assert.equal(baseline.tables.words.rows[0].lemma, 'book');
const files = fs.readdirSync(dir).filter(name => /^ai-probes-(baseline|after-api6|after)-.*\.json$/.test(name)).sort((a, b) => ['baseline', 'after-api6', 'after'].indexOf(read(a).phase) - ['baseline', 'after-api6', 'after'].indexOf(read(b).phase) || a.localeCompare(b));
for (const file of files) {
  const evidence = read(file);
  assert.equal(evidence.runId, runId, file);
  assert.ok(['baseline', 'after-api6', 'after'].includes(evidence.phase), file);
  const origin = new URL(evidence.deployment);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.origin, evidence.deployment);
  assert.equal(origin.origin, 'https://talkito-mu.vercel.app', 'Unexpected synthetic probe origin');
  assert.ok(Number.isFinite(Date.parse(evidence.startedAt)), file);
  assert.ok(Number.isFinite(Date.parse(evidence.finishedAt)), `Incomplete probe ${file}`);
  assert.ok(Date.parse(evidence.finishedAt) >= Date.parse(evidence.startedAt), file);
  assert.ok(evidence.candidateIds.length > 0, `Expected nonempty controlled candidate input ${file}`);
  assert.equal(new Set(evidence.candidateIds).size, evidence.candidateIds.length, file);
  assert.equal(evidence.samples.length, 3, file);
  const durations = [];
  for (const [index, sample] of evidence.samples.entries()) {
    assert.equal(sample.sample, index + 1, file);
    assert.equal(sample.endpoint, `/api/conversations/${evidence.conversationId}/vocabulary/candidates`, file);
    assert.ok(sample.status >= 200 && sample.status < 300, file);
    assert.ok(Number.isSafeInteger(sample.durationMs) && sample.durationMs >= 0, file);
    assert.equal(JSON.parse(sample.raw).ok === false, false, file);
    for (const header of ['serverTiming', 'vocabularyTrace', 'vocabularyTraceId']) {
      assert.ok(sample[header] == null || typeof sample[header] === 'string', `Invalid ${header}: ${file}`);
    }
    durations.push(sample.durationMs);
  }
  const sorted = [...durations].sort((a, b) => a - b);
  assert.deepEqual(evidence.metrics, { count: 3, minMs: sorted[0], medianMs: sorted[1], maxMs: sorted[2], firstMs: durations[0], repeatsMs: durations.slice(1) }, file);
  assert.doesNotMatch(JSON.stringify(evidence), /(?:Bearer\s|eyJ[A-Za-z0-9_-]{20,}\.|"(?:password|access_token|refresh_token)"\s*:)/, `Potential credential leak in ${file}`);
}
const probeAnchor = files.length ? read(files[0]) : null;
for (const file of files) {
  const evidence = read(file);
  assert.equal(evidence.conversationId, probeAnchor.conversationId, `Conversation differs: ${file}`);
  assert.deepEqual(evidence.candidateIds, probeAnchor.candidateIds, `Candidate IDs differ: ${file}`);
  assert.equal(evidence.input.status, 200, `Input fetch failed: ${file}`);
  assert.equal(evidence.input.raw, probeAnchor.input.raw, `Raw controlled input differs: ${file}`);
  const input = JSON.parse(evidence.input.raw);
  const anchorInput = JSON.parse(probeAnchor.input.raw);
  for (const field of ['language', 'nativeLanguageCode', 'messages', 'corrections', 'words']) {
    assert.ok(Object.hasOwn(input, field), `Missing input ${field}: ${file}`);
    assert.deepEqual(input[field], anchorInput[field], `Controlled input ${field} differs: ${file}`);
  }
}
// Snapshot evidence remains optional until the owner captures it. Missing files
// are reported as pending; no expected final user state is invented here.
const snapshots = fs.readdirSync(dir).filter(name => /^(?:inventory-|snapshot-|final-primary).*\.json$/.test(name)).sort();
const inventory = snapshot => Object.fromEntries(['words', 'word_senses'].map(name => [name, [...snapshot.tables[name].rows].sort((a, b) => a.id.localeCompare(b.id))]));
const inventoryAnchorName = 'inventory-before-baseline.json';
const inventoryAnchor = fs.existsSync(path.join(dir, inventoryAnchorName)) ? read(inventoryAnchorName) : null;
const contentFields = ['id', 'word_id', 'lemma', 'display_text', 'translation', 'review_state'];
const contentInventory = snapshot => Object.fromEntries(Object.entries(inventory(snapshot)).map(([name, rows]) => [name, rows.map(row => Object.fromEntries(contentFields.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]])))]));
const counterAnchorName = 'inventory-after-baseline.json';
const counterAnchor = fs.existsSync(path.join(dir, counterAnchorName)) ? read(counterAnchorName) : null;
const baselineCounterDeltas = [];
if (inventoryAnchor && counterAnchor) {
  for (const name of ['words', 'word_senses']) {
    for (const row of counterAnchor.tables[name].rows) {
      const before = inventoryAnchor.tables[name].rows.find(item => item.id === row.id);
      if (before && before.total_uses !== row.total_uses) baselineCounterDeltas.push({ table: name, id: row.id, translation: row.translation, before: before.total_uses, after: row.total_uses });
    }
  }
}
let immutableInventoriesChecked = 0;
let fullInventoriesAfterBaselineChecked = 0;
for (const file of snapshots) {
  const snapshot = read(file);
  assert.equal(snapshot.runId, runId, file);
  assert.equal(snapshot.user.id, manifest.userId, file);
  assert.equal(snapshot.user.auth_user_id, manifest.authId, file);
  for (const table of Object.values(snapshot.tables)) assert.equal(table.count, table.rows.length, file);
  if (file.startsWith('inventory-')) {
    assert.ok(inventoryAnchor, 'Inventory comparison needs the post-conversation anchor inventory-before-baseline.json');
    assert.deepEqual(contentInventory(snapshot), contentInventory(inventoryAnchor), `Word/sense content changed: ${file}`);
    if (['inventory-after-baseline.json', 'inventory-before-after.json', 'inventory-after-api6.json', 'inventory-after-phase.json'].includes(file)) {
      assert.ok(counterAnchor, 'Full inventory comparison needs inventory-after-baseline.json');
      assert.deepEqual(inventory(snapshot), inventory(counterAnchor), `Full inventory changed after baseline: ${file}`);
      fullInventoriesAfterBaselineChecked++;
    }
    immutableInventoriesChecked++;
  }
}
const semanticSamples = files.flatMap(file => read(file).samples.map(sample => {
  const response = JSON.parse(sample.raw);
  assert.ok(Array.isArray(response.groups), `Missing groups: ${file}`);
  const occurrenceMap = {};
  for (const group of response.groups) {
    assert.equal(group.occurrenceCount, group.candidateIds.length, `Occurrence mismatch: ${file}`);
    assert.equal(group.correctOccurrenceCount + group.incorrectOccurrenceCount, group.occurrenceCount, `Use counters mismatch: ${file}`);
    for (const id of group.candidateIds) {
      assert.ok(read(file).candidateIds.includes(id), `Unrequested candidate: ${file}`);
      assert.ok(!Object.hasOwn(occurrenceMap, id), `Duplicate candidate: ${file}`);
      occurrenceMap[id] = Object.fromEntries(['lemma', 'translation', 'partOfSpeech', 'kind', 'existingTranslation', 'eligible', 'correctOccurrenceCount', 'incorrectOccurrenceCount'].map(key => [key, group[key] ?? null]));
    }
  }
  return { file, sample: sample.sample, durationMs: sample.durationMs, serverTiming: sample.serverTiming ?? null, vocabularyTrace: sample.vocabularyTrace ?? null, vocabularyTraceId: sample.vocabularyTraceId ?? null, response, occurrenceMap };
}));
// Deliberately preserve the complete synthetic responses: differences in lemma,
// POS, translation, grouping and sense cannot disappear through normalization.
const responseComparisons = semanticSamples.slice(1).map(sample => ({
  baselineFile: semanticSamples[0].file, baselineSample: semanticSamples[0].sample, file: sample.file, sample: sample.sample, durationMs: sample.durationMs,
  changedCandidates: [...new Set([...Object.keys(semanticSamples[0].occurrenceMap), ...Object.keys(sample.occurrenceMap)])].filter(id => JSON.stringify(semanticSamples[0].occurrenceMap[id]) !== JSON.stringify(sample.occurrenceMap[id])).map(id => ({ id, before: semanticSamples[0].occurrenceMap[id] ?? null, after: sample.occurrenceMap[id] ?? null })),
  equalsFirstResponse: JSON.stringify(sample.response) === JSON.stringify(semanticSamples[0].response),
}));
const phases = Object.fromEntries(['baseline', 'after-api6', 'after'].map(phase => [phase, files.filter(file => read(file).phase === phase).length]));
const result = {
  offline: true,
  readOnly: true,
  runId,
  fixture: manifest.cleanup === 'passed' ? 'cleanup-recorded' : 'active',
  probesChecked: files.length,
  samplesChecked: semanticSamples.length,
  responseComparisons,
  requestTimings: semanticSamples.map(({ response, occurrenceMap, ...timing }) => timing),
  phases,
  snapshotsChecked: snapshots.length,
  inventoryAnchor: inventoryAnchor ? inventoryAnchorName : null,
  immutableInventoriesChecked,
  counterAnchor: counterAnchor ? counterAnchorName : null,
  fullInventoriesAfterBaselineChecked,
  baselineCounterDeltas,
  baselineCounterDeltaExplanation: 'Candidate analysis idempotently credited the existing known sense during baseline; content equality is checked from before baseline, full row equality only from after baseline.', 
  pending: [
    ...(!phases.baseline ? ['baseline-probes'] : []),
    ...(!phases['after-api6'] ? ['after-api6-probes'] : []),
    ...(!phases.after ? ['after-probes'] : []),
    ...(['inventory-before-baseline.json', 'inventory-after-baseline.json', 'inventory-before-after.json', 'inventory-after-api6.json', 'inventory-after-phase.json'].filter(name => !snapshots.includes(name)).map(name => `missing:${name}`)),
    ...(manifest.cleanup !== 'passed' ? ['cleanup'] : []),
  ],
  result: 'available-evidence-internal-consistency-passed',
  caveat: 'Does not prove AI quality, request serialization from durations alone, true cache cold/warm, deployment ownership, UI latency, or absence of personal data in arbitrary response text.',
};
console.log(JSON.stringify(result));
