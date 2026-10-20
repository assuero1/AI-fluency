// Exclusively the disposable identity allocated by the round09 fixture manifest.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';
import { getSupabaseAdmin } from './lib/supabase-admin.mjs';
const action = process.argv[2];
if (!['seed', 'run', 'inspect', 'reset-fallback', 'abandon-fallback'].includes(action)) throw Error('Use seed|run|inspect|reset-fallback. Seed only after mixed-adoption evidence is complete.');
const directory = 'docs/verification/auditoria-integral/evidencias/rodada09-mobile';
const manifestPath = `${directory}/fixture-manifest.json`;
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const credentials = JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round09-credentials.json', 'utf8'));
const env = readEnv('.env.qa.local'); assertQaEnvironment(env);
if (manifest.projectRef !== 'wrxnyfjqpniaucjdkobc' || new URL(required(env, 'SUPABASE_URL')).hostname !== 'wrxnyfjqpniaucjdkobc.supabase.co'
  || !/^mobile-round09-[0-9a-f-]{36}$/.test(manifest.runId) || credentials.runId !== manifest.runId
  || credentials.email !== `${manifest.runId}@example.com` || manifest.cleanup !== 'pending' || !manifest.profileId) throw Error('Fixture scope mismatch');
const unwrap = (result, label) => { if (result.error) throw Error(`${label}: ${result.error.message}`); return result.data; };
const admin = getSupabaseAdmin(env);
const identity = unwrap(await admin.auth.admin.getUserById(manifest.authId), 'Verify allocated Auth identity').user;
if (identity.id !== manifest.authId || identity.email !== credentials.email || identity.user_metadata?.audit_run_id !== manifest.runId) throw Error('Auth marker mismatch');
const own = unwrap(await admin.from('users').select('id,auth_user_id').eq('auth_user_id', manifest.authId).eq('id', manifest.userId).single(), 'Verify exact fixture user');
if (own.id !== manifest.userId || own.auth_user_id !== identity.id) throw Error('Public identity mismatch');
unwrap(await admin.from('language_profiles').select('id').eq('id', manifest.profileId).eq('user_id', manifest.userId).single(), 'Verify fixture profile');
const recordCreated = rows => {
  const current = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (current.runId !== manifest.runId || current.cleanup !== 'pending') throw Error('Manifest changed unexpectedly');
  for (const row of rows) if (!current.created.some(existing => existing.table === row.table && existing.id === row.id)) current.created.push(row);
  fs.writeFileSync(manifestPath, JSON.stringify(current, null, 2) + '\n');
};
const write = (name, data) => fs.writeFileSync(`${directory}/${name}.json`, JSON.stringify({ runId: manifest.runId, at: new Date().toISOString(), ...data }, null, 2) + '\n');
const words = unwrap(await admin.from('words').select('*').eq('user_id', manifest.userId).eq('language_profile_id', manifest.profileId).order('id').limit(1000), 'Read fixture vocabulary only');
const book = words.find(word => word.lemma === 'book');
if (!book) throw Error('Fixture book missing');
const originalPrimary = unwrap(await admin.from('word_senses').select('*').eq('user_id', manifest.userId).eq('word_id', book.id).eq('is_primary', true).single(), 'Read fixture primary only');
if (originalPrimary.translation !== 'livro') throw Error('Unexpected primary fixture meaning');
if (action === 'seed') {
  if (fs.existsSync(`${directory}/curriculum-seed.json`)) throw Error('Curriculum seed already exists; use run or inspect');
  if (words.length > 300) throw Error('Unexpected vocabulary size; refusing seed');
  const placeholders = Array.from({ length: 300 - words.length }, (_, index) => {
    const lemma = `roundeightplaceholder${String(index + 1).padStart(3, '0')}`;
    return { user_id: manifest.userId, language_profile_id: manifest.profileId, lemma, display_text: lemma,
      translation: 'marcador sintético de teste', canonical_key: JSON.stringify([manifest.userId, manifest.profileId, lemma]),
      forms_json: '[]', total_uses: 0, familiarity_score: 0, review_state: 'new' };
  });
  for (let index = 0; index < placeholders.length; index += 75) {
    const inserted = unwrap(await admin.from('words').insert(placeholders.slice(index, index + 75)).select('id'), 'Insert fixture threshold placeholders');
    recordCreated(inserted.map(row => ({ table: 'words', id: row.id })));
  }
  // Explicit synthetic condition for the curriculum gate, never learner achievement evidence.
  unwrap(await admin.from('word_senses').update({ last_rating: 'good', last_reviewed_at: new Date().toISOString() }).eq('id', originalPrimary.id).eq('word_id', book.id).eq('user_id', manifest.userId), 'Set synthetic successful-review condition');
  const primary = unwrap(await admin.from('word_senses').select('*').eq('id', originalPrimary.id).eq('user_id', manifest.userId).single(), 'Snapshot seeded primary');
  write('curriculum-seed', { originalWordCount: words.length, placeholderCount: placeholders.length, registeredWordCount: 300, book, primaryBeforeSyntheticCondition: originalPrimary, primary,
    caveat: 'Synthetic threshold and explicit successful-rating condition only. Placeholder rows have no senses, no uses and no mastery. This is not evidence of real learner knowledge. Curriculum opt-in uses existing session configuration fields; schema migration is outside this probe.' });
  console.log(JSON.stringify({ action, placeholderCount: placeholders.length, registeredWordCount: 300 }));
} else {
  const seed = JSON.parse(fs.readFileSync(`${directory}/curriculum-seed.json`, 'utf8'));
  const db = createClient(env.SUPABASE_URL, required(env, 'SUPABASE_ANON_KEY', ['NEXT_PUBLIC_SUPABASE_ANON_KEY']), { auth: { persistSession: false } });
  const login = unwrap(await db.auth.signInWithPassword(credentials), 'Authenticate synthetic fixture');
  if (login.user.id !== manifest.authId || login.user.user_metadata?.audit_run_id !== manifest.runId) throw Error('Session identity mismatch');
  const requests = [];
  async function api(path, method = 'GET', body) {
    const started = performance.now();
    const response = await fetch(`https://talkito-mu.vercel.app${path}`, { method, headers: { Authorization: `Bearer ${login.session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(180000) });
    const data = await response.json();
    requests.push({ path, method, startedAt: new Date(Date.now() - (performance.now() - started)).toISOString(), completedAt: new Date().toISOString(), status: response.status, durationMs: Math.round(performance.now() - started), serverTiming: response.headers.get('server-timing'), data });
    write(`curriculum-probe-${action}`, { requests, requestStartedAt: requests[0]?.startedAt });
    return { status: response.status, data };
  }
  if (action === 'reset-fallback' || action === 'abandon-fallback') {
    const requestedSession = process.argv[3];
    if (action === 'abandon-fallback' && !/^[0-9a-f-]{36}$/.test(requestedSession ?? '')) throw Error('Supply the exact recorded synthetic fallback session ID');
    const first = JSON.parse(fs.readFileSync(action === 'reset-fallback' ? `${directory}/curriculum-result.json` : `${directory}/curriculum-result-${requestedSession}.json`, 'utf8'));
    if (first.runId !== manifest.runId || first.checks.newSense !== false || first.checks.parentBook !== false) throw Error('Not the recorded failed curriculum probe');
    const session = unwrap(await admin.from('practice_sessions').select('id,status,type,user_id,language_profile_id,configuration_json').eq('id', first.sessionId).eq('user_id', manifest.userId).eq('language_profile_id', manifest.profileId).single(), 'Verify exact fallback lesson');
    if (session.type !== 'new_words' || session.status !== 'active') throw Error('Unexpected fallback session state');
    const configuration = typeof session.configuration_json === 'string' ? JSON.parse(session.configuration_json) : session.configuration_json;
    if (configuration.vocabularyLearningPolicy !== 'sense-curriculum-v1') throw Error('Unexpected lesson policy');
    const senses = unwrap(await admin.from('word_senses').select('*').eq('user_id', manifest.userId).eq('word_id', book.id).eq('is_primary', false), 'Read exclusively fixture failed target');
    const removals = senses.filter(sense => sense.translation === 'reservar' && sense.source === 'session' && Date.parse(sense.created_at) >= Date.parse(first.startedAt) && Date.parse(sense.created_at) <= Date.parse(first.completedAt) && manifest.created.some(row => row.table === 'word_senses' && row.id === sense.id));
    if (action === 'reset-fallback' && removals.length !== 1) throw Error('Expected exactly one manifested newly created reservar sense in the failed generation window');
    if (action === 'abandon-fallback' && removals.length) throw Error('Unexpected registered sense from incomplete lesson; refusing simple abandon');
    const abandoned = await api('/api/practice/new-words/abandon', 'POST', { sessionId: first.sessionId });
    if (abandoned.status !== 200) throw Error('Failed to abandon exact synthetic fallback lesson');
    if (action === 'abandon-fallback') { write(`curriculum-abandon-${first.sessionId}`, { sessionId: first.sessionId, reason: 'Fallback word lesson retained; no failed target sense was registered.' }); console.log(JSON.stringify({ action, abandonedSessionId: first.sessionId })); process.exit(0); }
    const sense = removals[0];
    unwrap(await admin.from('word_senses').delete().eq('id', sense.id).eq('word_id', book.id).eq('user_id', manifest.userId).eq('source', 'session').eq('is_primary', false), 'Remove exact failed unshown test sense');
    const remaining = unwrap(await admin.from('word_senses').select('id').eq('id', sense.id).eq('user_id', manifest.userId), 'Verify exact removal');
    if (remaining.length) throw Error('Failed test sense remains');
    write('curriculum-fallback-reset', { sessionId: first.sessionId, removed: { table: 'word_senses', id: sense.id, translation: sense.translation, source: sense.source, created_at: sense.created_at }, originalGenerationStartedAt: first.startedAt, originalGenerationCompletedAt: first.completedAt, reason: 'Specific manifested sense created by failed round09 test before exercise validation. Primary and word counters remain untouched.' });
    console.log(JSON.stringify({ action, abandonedSessionId: first.sessionId, removedSenseId: sense.id }));
    process.exit(0);
  }
  let sessionId;
  const began = performance.now();
  const startedAt = new Date().toISOString();
  if (action === 'run') {
    const result = await api('/api/practice/new-words', 'POST', { count: 1, vocabularyLearningPolicy: 'sense-curriculum-v1' });
    if (result.status !== 201 || !result.data.sessionId) throw Error(`Curriculum start failed HTTP ${result.status}; evidence saved`);
    sessionId = result.data.sessionId;
    recordCreated([{ table: 'practice_sessions', id: sessionId }]);
  }
  let active;
  for (let attempt = 0; attempt < (action === 'inspect' ? 1 : 90); attempt++) {
    const result = await api('/api/practice/new-words');
    if (result.status !== 200) throw Error(`Curriculum polling failed HTTP ${result.status}; evidence saved`);
    active = result.data.activeSession;
    if (!active?.preparing) break;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if (!active || active.preparing || active.failed) throw Error('Curriculum did not become ready; evidence saved');
  sessionId ??= active.sessionId;
  if (active.sessionId !== sessionId) throw Error('Unexpected active session');
  const primaryAfter = unwrap(await admin.from('word_senses').select('*').eq('id', seed.primary.id).eq('word_id', book.id).eq('user_id', manifest.userId).single(), 'Verify preserved primary');
  const wordAfter = unwrap(await admin.from('words').select('*').eq('id', book.id).eq('user_id', manifest.userId).eq('language_profile_id', manifest.profileId).single(), 'Verify preserved word');
  const targets = active.words ?? [];
  const target = targets[0];
  const newSenses = unwrap(await admin.from('word_senses').select('*').eq('user_id', manifest.userId).eq('word_id', book.id), 'Read fixture target senses');
  const cards = unwrap(await admin.from('flashcards').select('id,target_word_id,target_sense_id,sentence,translation,explanation').eq('user_id', manifest.userId).eq('practice_session_id', sessionId), 'Read fixture lesson exercises');
  for (const target of targets) {
    const ownedTarget = unwrap(await admin.from('words').select('id').eq('id', target.wordId).eq('user_id', manifest.userId).eq('language_profile_id', manifest.profileId).single(), 'Verify owned generated target');
    const ownedSense = unwrap(await admin.from('word_senses').select('id').eq('id', target.senseId).eq('word_id', ownedTarget.id).eq('user_id', manifest.userId).single(), 'Verify owned generated meaning');
    recordCreated([{ table: 'words', id: ownedTarget.id }, { table: 'word_senses', id: ownedSense.id }]);
  }
  recordCreated([...newSenses.filter(sense => sense.id !== seed.primary.id).map(sense => ({ table: 'word_senses', id: sense.id })), ...cards.map(card => ({ table: 'flashcards', id: card.id }))]);
  const checks = { singleTarget: targets.length === 1, newSense: target?.kind === 'new_sense', parentBook: target?.wordId === book.id,
    distinctFromPrimary: target?.senseId !== seed.primary.id && target?.translation !== 'livro', sixExercises: cards.length === 6,
    allLinkedToTarget: cards.every(card => card.target_sense_id === target?.senseId), primaryUnchanged: JSON.stringify(primaryAfter) === JSON.stringify(seed.primary),
    wordUnchanged: JSON.stringify(wordAfter) === JSON.stringify(seed.book), contrastVisible: Boolean(target?.knownMeaning && target?.explanation) };
  write(`curriculum-result-${sessionId}`, { sessionId, startedAt, completedAt: new Date().toISOString(), generationMs: Math.round(performance.now() - began), checks, targets, cards, newSenses, primaryAfter, wordAfter,
    caveat: 'One synthetic API lesson with live AI, not a product benchmark. Atomic conversation-policy migration is outside the scope of this curriculum probe. Semantic acceptance is model-reviewed; human meaning review remains useful.' });
  console.log(JSON.stringify({ action, sessionId, startedAt, completedAt: new Date().toISOString(), checks, generationMs: Math.round(performance.now() - began) }));
  if (Object.values(checks).some(value => !value)) process.exitCode = 1;
}
