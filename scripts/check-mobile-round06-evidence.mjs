// Offline consistency checker: never loads credentials, env, SDKs or remote resources.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = path.resolve('docs/verification/auditoria-integral/evidencias/rodada06-mobile');
let runId;
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const manifestName = fs.existsSync(path.join(dir, 'primary-fixture-manifest.json')) ? 'primary-fixture-manifest.json' : 'fixture-manifest.json';
const manifest = read(manifestName);
runId = manifest.runId;
assert.match(runId, /^mobile-round06-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
assert.equal(manifest.projectRef, 'wrxnyfjqpniaucjdkobc');
assert.equal(manifest.ready, true);
assert.ok(['pending', 'passed'].includes(manifest.cleanup), 'Unexpected cleanup state');
if (manifest.cleanup === 'passed') assert.ok(Number.isFinite(Date.parse(manifest.cleanedAt)), 'Cleanup passed requires cleanedAt');
const files = fs.readdirSync(dir).filter(name => /^ai-probes-(baseline|after)-.*\.json$/.test(name));
assert.ok(files.length > 0, 'No probes');
let anchor;
const failed = [];
for (const file of files) {
  const evidence = read(file);
  assert.equal(evidence.runId, runId);
  assert.equal(evidence.deployment, 'https://talkito-mu.vercel.app');
  if (evidence.samples.some(sample => sample.status !== 200)) {
    assert.doesNotMatch(JSON.stringify(evidence), /(?:Bearer\s|"(?:password|access_token|refresh_token)"\s*:)/);
    failed.push({ file, samples: evidence.samples.map(({ status, durationMs, vocabularyTrace }) => ({ status, durationMs, vocabularyTrace })) });
    continue;
  }
  assert.equal(evidence.samples.length, 3);
  assert.ok(evidence.finishedAt);
  assert.ok(evidence.candidateIds.length > 0);
  const input = JSON.parse(evidence.input.raw);
  if (!anchor) anchor = { evidence, input };
  assert.equal(evidence.conversationId, anchor.evidence.conversationId);
  assert.deepEqual(evidence.candidateIds, anchor.evidence.candidateIds);
  for (const field of ['messages','corrections','language','nativeLanguageCode']) assert.deepEqual(input[field], anchor.input[field]);
  for (const sample of evidence.samples) {
    assert.equal(sample.status, 200);
    assert.ok(Number.isSafeInteger(sample.durationMs));
    assert.notEqual(JSON.parse(sample.raw).ok, false);
  }
  assert.doesNotMatch(JSON.stringify(evidence), /(?:Bearer\s|"(?:password|access_token|refresh_token)"\s*:)/);
  const times = evidence.samples.map(sample => sample.durationMs);
  const sorted = [...times].sort((a,b)=>a-b);
  assert.deepEqual(evidence.metrics, {count:3,minMs:sorted[0],medianMs:sorted[1],maxMs:sorted[2],firstMs:times[0],repeatsMs:times.slice(1)});
  console.log(JSON.stringify({ file, metrics: evidence.metrics }));
}
console.log(JSON.stringify({ ok: true, failedAttempts: failed, runId, phases: files.map(file => read(file).phase), caveat: 'Remote semantics and emulator must be reviewed separately; first sample is not proven cold.' }));

if (fs.existsSync(path.join(dir, 'inventory-after-process-restart.json'))) {
  const saved = read('inventory-after-ui-save.json');
  const reopened = read('inventory-after-process-restart.json');
  const counters = snapshot => ({ words: snapshot.tables.words.rows.map(({id,total_uses})=>({id,total_uses})).sort((a,b)=>a.id.localeCompare(b.id)), senses: snapshot.tables.word_senses.rows.map(({id,total_uses})=>({id,total_uses})).sort((a,b)=>a.id.localeCompare(b.id)), ledger: snapshot.tables.word_usage_summaries.rows });
  assert.equal(saved.runId, runId); assert.equal(reopened.runId, runId);
  assert.deepEqual(counters(saved), counters(reopened));
  assert.deepEqual(reopened.tables.words.rows.map(({lemma,total_uses})=>({lemma,total_uses})).sort((a,b)=>a.lemma.localeCompare(b.lemma)), [{lemma:'book',total_uses:6},{lemma:'bought',total_uses:2}]);
  assert.deepEqual(reopened.tables.word_senses.rows.map(({translation,total_uses})=>({translation,total_uses})).sort((a,b)=>a.translation.localeCompare(b.translation)), [{translation:'comprei',total_uses:2},{translation:'livro',total_uses:4},{translation:'reservar',total_uses:2}]);
  console.log(JSON.stringify({ persistence: 'passed', countersAndLedgerUnchangedOnRestart: true }));
}
