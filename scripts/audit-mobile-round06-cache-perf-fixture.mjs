// Dedicated secondary cache-perf fixture; never uses primary round06 paths.
// Disposable mobile audit identity. Never reads an established learner account.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';
import { getSupabaseAdmin } from './lib/supabase-admin.mjs';
import { createClient } from '@supabase/supabase-js';

const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const roundFlags = process.argv.filter(value => value === '--round').length;
const round = arg('--round') ?? '06';
if (roundFlags > 1 || (roundFlags === 1 && arg('--round') === undefined) || !['06'].includes(round)) throw new Error('--round must be supplied at most once with 06.');
const action = process.argv[2];
if (!['create', 'inspect', 'cleanup', 'seed', 'mark-surface', 'seed-legacy'].includes(action)) throw new Error('Usage: node scripts/audit-mobile-fixture.mjs create|inspect|cleanup --expected-project-ref wrxnyfjqpniaucjdkobc [--env .env.qa.local] [--round 06]');
const env = readEnv(arg('--env') ?? '.env.qa.local');
assertQaEnvironment(env);
for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) required(env, key);
const projectRef = 'wrxnyfjqpniaucjdkobc';
if (arg('--expected-project-ref') !== projectRef || new URL(env.SUPABASE_URL).hostname !== `${projectRef}.supabase.co`) throw new Error('Explicit expected project ref must match the established project wrxnyfjqpniaucjdkobc.');
const admin = getSupabaseAdmin(env);
const credentialsPath = `/private/tmp/talkito-mobile-round${round}-cache-perf-credentials.json`;
const outputDir = path.resolve(`docs/verification/auditoria-integral/evidencias/rodada${round}-mobile-cache-perf`);
const manifestPath = path.join(outputDir, 'fixture-manifest.json');
let manifest;
const save = () => { fs.mkdirSync(outputDir, { recursive: true }); fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`); };
const unwrap = (result, label) => { if (result.error) throw new Error(`${label}: ${result.error.message}`); return result.data; };
async function insert(table, fields) {
  const data = unwrap(await admin.from(table).insert({ ...fields, user_id: manifest.userId }).select('id').single(), `Insert ${table}`);
  manifest.created.push({ table, id: data.id }); save(); return data.id;
}
async function verifyIdentity() {
  if (manifest.projectRef !== projectRef || !new RegExp(`^mobile-round${round}-[0-9a-f-]{36}$`).test(manifest.runId) || !manifest.authId) throw new Error('Invalid fixture manifest.');
  const { user } = unwrap(await admin.auth.admin.getUserById(manifest.authId), 'Read exclusively allocated Auth identity');
  if (user.email !== `${manifest.runId}@example.com` || user.user_metadata?.audit_run_id !== manifest.runId) throw new Error('Exclusive identity marker mismatch; refusing access.');
  const users = unwrap(await admin.from('users').select('id,auth_user_id,xp_total,active_language_id,native_language_code,timezone').eq('auth_user_id', manifest.authId), 'Read fixture user');
  if (users.length !== 1 || (manifest.userId && users[0].id !== manifest.userId)) throw new Error('Public identity mismatch.');
  manifest.userId = users[0].id; save(); return users[0];
}
const selections = {
  language_profiles: 'id,language_code,language_name,level',
  conversations: 'id,status,started_at,ended_at,duration_seconds,summary',
  messages: 'id,conversation_id,role,text,created_at',
  corrections: '*', words: '*',
  word_senses: '*',
  practice_sessions: '*',
  daily_feedbacks: 'id,date,correction_score,fluency_score,new_words_count',
  flashcard_attempts: '*', word_usage_summaries: '*',
  app_events: '*', engagement_achievements: '*',
};
async function inspect() {
  const user = await verifyIdentity();
  const tables = {};
  for (const [table, selection] of Object.entries(selections)) {
    const result = await admin.from(table).select(selection, { count: 'exact' }).eq('user_id', manifest.userId).limit(200);
    unwrap(result, `Inspect ${table}`); tables[table] = { count: result.count, rows: result.data };
  }
  const snapshot = { runId: manifest.runId, inspectedAt: new Date().toISOString(), user, tables };
  fs.writeFileSync(path.join(outputDir, `inspect-${Date.now()}.json`), `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(JSON.stringify(snapshot, null, 2));
}
if (action === 'create') {
  if (!process.argv.includes('--resume-allocation') && fs.existsSync(credentialsPath)) throw new Error('Credential file already exists; inspect or cleanup the existing fixture first.');
  if (!process.argv.includes('--resume-allocation') && fs.existsSync(manifestPath) && JSON.parse(fs.readFileSync(manifestPath, 'utf8')).cleanup !== 'passed') throw new Error('An unfinished fixture manifest exists.');
  const reserved = process.argv.includes('--resume-allocation') ? JSON.parse(fs.readFileSync(credentialsPath, 'utf8')) : null;
  if (reserved && JSON.parse(fs.readFileSync(manifestPath, 'utf8')).authId) throw new Error('Already allocated; refusing resume');
  const runId = reserved?.runId ?? `mobile-round${round}-${randomUUID()}`;
  const email = `${runId}@example.com`;
  const password = reserved?.password ?? `Aa1!${randomBytes(32).toString('base64url')}`;
  manifest = { runId, projectRef, createdAt: new Date().toISOString(), created: [], cleanup: 'pending', baseline: 'Only book/livro vocabulary; no conversations, sessions, feedback or fabricated progress.' };
  save();
  // Reserve credentials securely before remote allocation; never print secrets.
  if (!reserved) fs.writeFileSync(credentialsPath, JSON.stringify({ runId, email, password }, null, 2), { mode: 0o600, flag: 'wx' });
  const { user } = unwrap(await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: 'Auditoria Mobile Sintética', audit_run_id: runId } }), 'Allocate fixture identity');
  manifest.authId = user.id; save();
  await verifyIdentity();
  const profileId = await insert('language_profiles', { language_code: 'en', language_name: 'Inglês', level: 'Intermediário (B1)', correction_style: 'Corrigir sempre' });
  unwrap(await admin.from('users').update({ active_language_id: profileId, native_language_code: 'pt-BR', timezone: 'America/Sao_Paulo' }).eq('id', manifest.userId).eq('auth_user_id', manifest.authId), 'Configure fixture user');
  const wordId = await insert('words', { language_profile_id: profileId, lemma: 'book', display_text: 'book', translation: 'livro', review_state: 'review', total_uses: 0, canonical_key: `${manifest.userId}:${profileId}:book` });
  await insert('word_senses', { word_id: wordId, translation: 'livro', part_of_speech: 'noun', source: 'manual', is_primary: true, total_uses: 0, review_state: 'review', example_sentence: 'I read a book every week.' });
  manifest.profileId = profileId;
  const at = new Date().toISOString();
  const conversationId = await insert('conversations', { language_profile_id: profileId, mode: 'free_conversation', interaction_mode: 'conversation', target_user_message_count: 0, status: 'completed', started_at: at, ended_at: at, duration_seconds: 120, ai_model_used: 'synthetic-round06', summary: 'Synthetic surface vocabulary QA.' });
  const texts = [
    ['assistant', 'Tell me about your book and your plans.'],
    ['user', 'I read a book yesterday. I bought a book at the shop.'],
    ['assistant', 'What will you book next?'],
    ['user', 'I will book a room today. I bought tickets yesterday.'],
    ['user', 'The book is good. I book a table every week.'],
  ];
  for (const [index, [role, text]] of texts.entries()) await insert('messages', { conversation_id: conversationId, role, text, transcript_text: text, language_detected: 'en', tokens_used: 0, channel: 'practice', created_at: new Date(Date.parse(at) + index * 1000).toISOString() });
  manifest.conversationId = conversationId;
  manifest.ready = true; save();
  console.log(JSON.stringify({ runId, userId: manifest.userId, ready: true, manifestPath, credentialsPath }));
} else {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (action === 'seed-legacy') {
    await verifyIdentity();
    if (!manifest.ready || manifest.legacyConversationId) throw new Error('Fixture not ready or legacy already present');
    const at = new Date().toISOString();
    const conversationId = await insert('conversations', { language_profile_id: manifest.profileId, mode: 'free_conversation', interaction_mode: 'conversation', target_user_message_count: 0, status: 'completed', started_at: at, ended_at: at, duration_seconds: 30, ai_model_used: 'synthetic-round06-legacy', summary: 'Synthetic unmarked historical conversation.' });
    await insert('messages', { conversation_id: conversationId, role: 'user', text: 'I bought a book yesterday.', transcript_text: 'I bought a book yesterday.', language_detected: 'en', tokens_used: 0, channel: 'practice', created_at: at });
    manifest.legacyConversationId = conversationId; save();
    console.log(JSON.stringify({ runId: manifest.runId, legacyConversationId: conversationId }));
  } else if (action === 'mark-surface') {
    await verifyIdentity();
    if (!manifest.ready || manifest.cleanup !== 'pending' || !manifest.conversationId || !manifest.profileId) throw new Error('Incomplete fixture');
    const own = unwrap(await admin.from('conversations').select('id').eq('id', manifest.conversationId).eq('user_id', manifest.userId).single(), 'Validate own conversation');
    const rows = unwrap(await admin.from('practice_sessions').select('id,configuration_json').eq('user_id', manifest.userId).eq('conversation_id', own.id), 'Read own session marker');
    if (rows.length) throw new Error('Refusing to replace existing configuration');
    const configuration = JSON.stringify({ interactionMode: 'conversation', targetUserMessageCount: 0, vocabularyModel: 'surface-v1' });
    const id = await insert('practice_sessions', { language_profile_id: manifest.profileId, conversation_id: own.id, type: 'conversation', focus: 'Synthetic round06 surface QA', configuration_json: configuration, created_at: new Date().toISOString() });
    fs.writeFileSync(path.join(outputDir, 'surface-marker-delta.json'), JSON.stringify({ runId: manifest.runId, conversationId: own.id, sessionId: id, before: null, after: JSON.parse(configuration), at: new Date().toISOString(), caveat: 'Explicit fixture metadata delta only; messages and corrections unchanged.' }, null, 2));
    console.log(JSON.stringify({ runId: manifest.runId, marked: true, sessionId: id }));
  } else if (action === 'seed') {
    await verifyIdentity();
    const conversationId = manifest.created.find(row => row.table === 'conversations')?.id;
    if (!conversationId) throw new Error('No reserved conversation');
    const existing = unwrap(await admin.from('messages').select('id').eq('user_id', manifest.userId).eq('conversation_id', conversationId), 'Check own messages');
    if (existing.length) throw new Error('Messages already present');
    const texts = [['assistant', 'Tell me about your book and your plans.'], ['user', 'I read a book yesterday. I bought a book at the shop.'], ['assistant', 'What will you book next?'], ['user', 'I will book a room today. I bought tickets yesterday.'], ['user', 'The book is good. I book a table every week.']];
    const at = Date.now();
    for (const [index, [role, text]] of texts.entries()) await insert('messages', { conversation_id: conversationId, role, text, transcript_text: text, language_detected: 'en', tokens_used: 0, channel: 'practice', created_at: new Date(at + index * 1000).toISOString() });
    manifest.conversationId = conversationId; manifest.ready = true; save();
    console.log(JSON.stringify({ runId: manifest.runId, conversationId, ready: true }));
  } else if (action === 'inspect') await inspect();
  else {
    await verifyIdentity();
    // Explicit ownership-scoped list, then delete only returned IDs. Includes rows
    // generated by this synthetic account during the UI audit; never scans users.
    const tables = ['flashcard_attempts', 'flashcards', 'word_occurrences', 'word_usage_summaries', 'corrections', 'messages', 'word_senses', 'words', 'practice_sessions', 'conversations', 'topics', 'daily_feedbacks', 'app_events', 'engagement_achievements', 'push_subscriptions', 'ai_provider_settings', 'voice_provider_settings', 'language_profiles'];
    manifest.cleanup = 'running'; manifest.removed = manifest.removed ?? []; save();
    for (const table of tables) {
      for (;;) {
        const rows = unwrap(await admin.from(table).select('id').eq('user_id', manifest.userId).limit(200), `List own ${table}`);
        if (!rows.length) break;
        const ids = rows.map(row => row.id);
        unwrap(await admin.from(table).delete().in('id', ids).eq('user_id', manifest.userId), `Remove own ${table}`);
        const remains = unwrap(await admin.from(table).select('id').in('id', ids).eq('user_id', manifest.userId), `Verify removed ${table}`);
        if (remains.length) throw new Error(`Residual fixture rows in ${table}`);
        manifest.removed.push({ table, ids }); save();
      }
    }
    // Revoke this disposable identity's refresh sessions before removing Auth.
    const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
    if (credentials.runId !== manifest.runId || credentials.email !== `${manifest.runId}@example.com`) throw new Error('Cleanup credential marker mismatch');
    const authClient = createClient(env.SUPABASE_URL, required(env, 'SUPABASE_ANON_KEY', ['NEXT_PUBLIC_SUPABASE_ANON_KEY']), { auth: { persistSession: false, autoRefreshToken: false } });
    const signedIn = unwrap(await authClient.auth.signInWithPassword({ email: credentials.email, password: credentials.password }), 'Authenticate isolated cleanup session');
    if (signedIn.user.id !== manifest.authId) throw new Error('Cleanup session identity mismatch');
    unwrap(await authClient.auth.signOut({ scope: 'global' }), 'Revoke fixture refresh sessions');
    // Remaining auxiliary tables use ON DELETE CASCADE on user/profile/session.
    unwrap(await admin.auth.admin.deleteUser(manifest.authId), 'Delete exclusively allocated Auth identity');
    const remaining = unwrap(await admin.from('users').select('id').eq('auth_user_id', manifest.authId), 'Verify public user removal');
    if (remaining.length) throw new Error('Residual synthetic user.');
    manifest.cleanup = 'passed'; manifest.cleanedAt = new Date().toISOString(); save();
    fs.rmSync(credentialsPath, { force: true });
    console.log(JSON.stringify({ runId: manifest.runId, cleanup: manifest.cleanup, manifestPath }));
  }
}
