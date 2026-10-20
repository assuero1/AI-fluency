// Offline consistency checker: never loads credentials, env, SDKs or remote resources.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = path.resolve('docs/verification/auditoria-integral/evidencias/rodada03-mobile');
const runId = 'mobile-round03-e1f8b177-cf81-4bb0-a762-c8aa280ba911';
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const manifestName = fs.existsSync(path.join(dir, 'primary-fixture-manifest.json')) ? 'primary-fixture-manifest.json' : 'fixture-manifest.json';
const manifest = read(manifestName);
assert.equal(manifest.runId, runId);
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
const files = fs.readdirSync(dir).filter(name => /^ai-probes-(baseline|after)-.*\.json$/.test(name)).sort();
for (const file of files) {
  const evidence = read(file);
  assert.equal(evidence.runId, runId, file);
  assert.ok(['baseline', 'after'].includes(evidence.phase), file);
  const origin = new URL(evidence.deployment);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.origin, evidence.deployment);
  assert.equal(origin.origin, 'https://talkito-mu.vercel.app', 'Unexpected synthetic probe origin');
  assert.ok(Number.isFinite(Date.parse(evidence.startedAt)), file);
  assert.ok(Number.isFinite(Date.parse(evidence.finishedAt)), `Incomplete probe ${file}`);
  assert.ok(Date.parse(evidence.finishedAt) >= Date.parse(evidence.startedAt), file);
  assert.ok(evidence.candidateIds.length > 0, file);
  assert.equal(new Set(evidence.candidateIds).size, evidence.candidateIds.length, file);
  assert.equal(evidence.samples.length, 3, file);
  const durations = [];
  for (const [index, sample] of evidence.samples.entries()) {
    assert.equal(sample.sample, index + 1, file);
    assert.equal(sample.endpoint, `/api/conversations/${evidence.conversationId}/vocabulary/candidates`, file);
    assert.ok(sample.status >= 200 && sample.status < 300, file);
    assert.ok(Number.isSafeInteger(sample.durationMs) && sample.durationMs >= 0, file);
    assert.equal(JSON.parse(sample.raw).ok === false, false, file);
    durations.push(sample.durationMs);
  }
  const sorted = [...durations].sort((a, b) => a - b);
  assert.deepEqual(evidence.metrics, { count: 3, minMs: sorted[0], medianMs: sorted[1], maxMs: sorted[2], firstMs: durations[0], repeatsMs: durations.slice(1) }, file);
  assert.doesNotMatch(JSON.stringify(evidence), /(?:Bearer\s|eyJ[A-Za-z0-9_-]{20,}\.|"(?:password|access_token|refresh_token)"\s*:)/, `Potential credential leak in ${file}`);
}
let finalSnapshotChecked = false;
if (fs.existsSync(path.join(dir, 'final-primary.json'))) {
  const snapshot = read('final-primary.json');
  assert.equal(snapshot.runId, runId);
  assert.equal(snapshot.user.id, manifest.userId);
  assert.equal(snapshot.user.auth_user_id, manifest.authId);
  for (const table of Object.values(snapshot.tables)) assert.equal(table.count, table.rows.length);
  const words = snapshot.tables.words.rows;
  assert.equal(words.length, 3);
  for (const [lemma, translation, uses] of [['book', 'livro', 3], ['buy', 'comprar', 1], ['library', 'biblioteca', 0]]) {
    const matches = words.filter(word => word.lemma === lemma);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].translation, translation);
    assert.equal(matches[0].total_uses, uses);
  }
  assert.ok(!words.some(word => ['go', 'goed', 'bought'].includes(word.lemma)));
  const attempts = snapshot.tables.flashcard_attempts.rows;
  assert.equal(attempts.length, 5);
  assert.equal(attempts.filter(attempt => attempt.was_correct).length, 2);
  for (const attempt of attempts) assert.equal(attempt.user_id, manifest.userId);
  const session = snapshot.tables.practice_sessions.rows.find(row => row.type === 'new_words');
  assert.equal(session.status, 'completed');
  assert.equal(session.correct_count, 2);
  const focus = JSON.parse(session.focus);
  assert.equal(focus.result.score, 40);
  assert.equal(focus.result.sentenceCount, 5);
  assert.equal(focus.effectsState, 'effects_completed');
  const daily = snapshot.tables.daily_feedbacks.rows;
  assert.equal(daily.length, 1);
  assert.equal(daily[0].new_words_count, 2);
  assert.equal(daily[0].correction_score, 9);
  assert.equal(daily[0].fluency_score, 8);
  finalSnapshotChecked = true;
}
let cleanupFinalChecked = false;
if (fs.existsSync(path.join(dir, 'cleanup-final.json'))) {
  const cleanup = read('cleanup-final.json');
  const secondary = read('secondary-fixture-manifest.json');
  assert.equal(cleanup.credentialsExist, false);
  for (const [label, expected] of [['primary', manifest], ['secondary', secondary]]) {
    assert.equal(expected.cleanup, 'passed');
    assert.ok(Number.isFinite(Date.parse(expected.cleanedAt)));
    assert.equal(cleanup.identities[label].runId, expected.runId);
    assert.equal(cleanup.identities[label].cleanup, 'passed');
    assert.equal(cleanup.identities[label].cleanedAt, expected.cleanedAt);
  }
  assert.notEqual(secondary.runId, runId);
  cleanupFinalChecked = true;
}
const result = { offline: true, manifest: manifestName, finalSnapshotChecked, cleanupFinalChecked, fixture: manifest.cleanup === 'passed' ? 'cleanup-recorded' : 'active', probesChecked: files.length, result: files.length ? 'internal-consistency-passed' : 'fixture-passed-probes-pending', caveat: 'Does not prove AI quality, true cache cold/warm, deployment ownership, UI latency or absence of personal data in arbitrary response text.' };
fs.writeFileSync(path.join(dir, 'offline-check-result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result));
