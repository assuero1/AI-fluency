// Dedicated secondary cache-perf fixture; never uses primary round06 paths.
// Round 06 only. Reads only its synthetic identity; candidates can credit its known senses.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';

const flags = new Set(['--phase', '--deployment', '--conversation', '--env']);
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const flag = process.argv[i];
  const value = process.argv[i + 1];
  if (!flags.has(flag) || options[flag] !== undefined || !value || value.startsWith('--')) throw new Error('Expected unique --phase baseline|after --deployment URL --conversation UUID [--env PATH].');
  options[flag] = value;
}
if (!['baseline', 'after'].includes(options['--phase'])) throw new Error('--phase baseline|after is required.');
const deployment = new URL(options['--deployment']);
if (deployment.protocol !== 'https:' || deployment.username || deployment.password || deployment.search || deployment.hash || deployment.pathname !== '/') throw new Error('--deployment must be an explicit HTTPS origin.');
if (deployment.origin !== 'https://talkito-mu.vercel.app') throw new Error('Only the established Talkito production origin is allowed for this synthetic probe.');
const conversationId = options['--conversation'];
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId ?? '')) throw new Error('--conversation UUID is required.');
const outputDir = path.resolve('docs/verification/auditoria-integral/evidencias/rodada06-mobile-cache-perf');
const manifest = JSON.parse(fs.readFileSync(path.join(outputDir, 'fixture-manifest.json'), 'utf8'));
const credentials = JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round06-cache-perf-credentials.json', 'utf8'));
const expectedRunId = manifest.runId;
if (!/^mobile-round06-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(expectedRunId ?? '')) throw new Error('Invalid round 06 manifest run ID.');
const projectRef = 'wrxnyfjqpniaucjdkobc';
if (manifest.runId !== expectedRunId || credentials.runId !== expectedRunId || credentials.email !== `${expectedRunId}@example.com` || manifest.projectRef !== projectRef || !manifest.authId || !manifest.userId || !manifest.ready || manifest.cleanup !== 'pending') throw new Error('Round 06 exclusive fixture marker mismatch.');
const env = readEnv(options['--env'] ?? '.env.qa.local');
assertQaEnvironment(env);
if (new URL(required(env, 'SUPABASE_URL')).hostname !== `${projectRef}.supabase.co`) throw new Error('Unexpected Supabase project.');
const client = createClient(env.SUPABASE_URL, required(env, 'SUPABASE_ANON_KEY', ['NEXT_PUBLIC_SUPABASE_ANON_KEY']), { auth: { persistSession: false, autoRefreshToken: false } });
const unwrap = (result, label) => { if (result.error) throw new Error(`${label}: ${result.error.message}`); return result.data; };
const login = unwrap(await client.auth.signInWithPassword({ email: credentials.email, password: credentials.password }), 'Synthetic login');
const identity = unwrap(await client.auth.getUser(), 'Validate authenticated identity').user;
if (identity.id !== manifest.authId || identity.email !== credentials.email || identity.user_metadata?.audit_run_id !== expectedRunId) throw new Error('Authenticated identity ownership mismatch.');
const ownUser = unwrap(await client.from('users').select('id,auth_user_id').eq('auth_user_id', identity.id).single(), 'Read RLS synthetic user');
if (ownUser.id !== manifest.userId) throw new Error('Public fixture user mismatch.');
const ownConversation = unwrap(await client.from('conversations').select('id,user_id,status').eq('id', conversationId).eq('user_id', manifest.userId).single(), 'Check conversation ownership using RLS');
if (ownConversation.user_id !== manifest.userId || ownConversation.status !== 'completed') throw new Error('Expected exclusively owned completed conversation.');
const stamp = `${options['--phase']}-${new Date().toISOString().replaceAll(':', '-')}`;
const evidence = { runId: expectedRunId, phase: options['--phase'], deployment: deployment.origin, conversationId, startedAt: new Date().toISOString(), caveat: 'First sample is first-in-series, not proven server/process/cache cold. Candidates may idempotently credit known senses of this fixture.', samples: [] };
const save = () => fs.writeFileSync(path.join(outputDir, `ai-probes-${stamp}.json`), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
async function request(relative, method = 'GET', body) {
  const start = performance.now();
  const response = await fetch(new URL(relative, deployment), { method, headers: { Authorization: `Bearer ${login.session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(180_000) });
  const raw = await response.text();
  const result = { status: response.status, durationMs: Math.round(performance.now() - start), serverTiming: response.headers.get('server-timing'), vercelId: response.headers.get('x-vercel-id'), vercelCache: response.headers.get('x-vercel-cache'), vocabularyTrace: response.headers.get('x-vocabulary-trace'), vocabularyTraceId: response.headers.get('x-vocabulary-trace-id'), raw };
  let json;
  try { json = JSON.parse(raw); } catch { throw new Error(`Non-JSON response (${response.status}); stop without storing potentially unrelated deployment response.`); }
  if (!response.ok || json.ok === false) { evidence.samples.push({ endpoint: relative, ...result }); save(); throw new Error(`Probe failed (${response.status}); see isolated evidence.`); }
  return { result, json };
}
const endpoint = `/api/conversations/${conversationId}/vocabulary/candidates`;
const input = await request(`${endpoint}?mode=input`);
evidence.input = input.result;
// Reuse the exact device extraction contract, with only compile-time TS types removed.
const source = fs.readFileSync(new URL('../packages/contracts/src/vocabulary.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
const { extractContextualVocabularyCandidates } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const data = input.json;
const inputSnapshotPath = path.join(outputDir, 'baseline-controlled-input.json');
if (options['--phase'] === 'baseline') fs.writeFileSync(inputSnapshotPath, JSON.stringify(data, null, 2));
else { const before = JSON.parse(fs.readFileSync(inputSnapshotPath, 'utf8')); for (const field of ['messages', 'corrections', 'language', 'nativeLanguageCode']) if (JSON.stringify(before[field]) !== JSON.stringify(data[field])) throw new Error(`Controlled input changed: ${field}`); }
if (!Array.isArray(data.messages) || !Array.isArray(data.corrections)) throw new Error('Unexpected vocabulary input contract.');
const ids = extractContextualVocabularyCandidates(data.messages, data.corrections, data.language, data.nativeLanguageCode).filter(candidate => candidate.source === 'user').map(candidate => candidate.id);
if (!ids.length) throw new Error('No synthetic learner vocabulary candidates.');
evidence.candidateIds = ids;
evidence.requestBody = { newCandidateIds: ids, includeNewSenses: true, ...(options['--phase'] === 'after' ? { vocabularyModel: 'surface-v1' } : {}) };
save();
for (let i = 0; i < 3; i++) {
  const { result } = await request(endpoint, 'POST', evidence.requestBody);
  evidence.samples.push({ sample: i + 1, label: i === 0 ? 'first-in-series-cold-unconfirmed' : 'repeat-warm-unconfirmed', endpoint, ...result });
  save();
}
const durations = evidence.samples.map(sample => sample.durationMs).sort((a, b) => a - b);
evidence.metrics = { count: durations.length, minMs: durations[0], medianMs: durations[1], maxMs: durations.at(-1), firstMs: evidence.samples[0].durationMs, repeatsMs: evidence.samples.slice(1).map(sample => sample.durationMs) };
evidence.finishedAt = new Date().toISOString();
save();
console.log(JSON.stringify({ runId: expectedRunId, phase: evidence.phase, metrics: evidence.metrics, evidencePath: path.join(outputDir, `ai-probes-${stamp}.json`) }));
