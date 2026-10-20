// Disposable round08 identity only. Never enumerates established learners.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';
const dir = 'docs/verification/auditoria-integral/evidencias/rodada08-mobile';
const manifest = JSON.parse(fs.readFileSync(`${dir}/fixture-manifest.json`, 'utf8'));
const credentials = JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round08-credentials.json', 'utf8'));
const env = readEnv('.env.qa.local'); assertQaEnvironment(env);
if (manifest.projectRef !== 'wrxnyfjqpniaucjdkobc' || !/^mobile-round08-[0-9a-f-]{36}$/.test(manifest.runId) || credentials.runId !== manifest.runId || credentials.email !== `${manifest.runId}@example.com` || manifest.cleanup !== 'pending') throw Error('Fixture scope mismatch');
const db = createClient(required(env, 'SUPABASE_URL'), required(env, 'SUPABASE_ANON_KEY', ['NEXT_PUBLIC_SUPABASE_ANON_KEY']), { auth: { persistSession: false } });
const unwrap = r => { if (r.error) throw Error(r.error.message); return r.data; };
const login = unwrap(await db.auth.signInWithPassword(credentials));
const identity = unwrap(await db.auth.getUser()).user;
if (identity.id !== manifest.authId || identity.user_metadata?.audit_run_id !== manifest.runId) throw Error('Identity mismatch');
const own = unwrap(await db.from('users').select('id').eq('auth_user_id', identity.id).single());
if (own.id !== manifest.userId) throw Error('User mismatch');
const evidence = { runId: manifest.runId, at: new Date().toISOString(), requests: [] };
for (const policy of ['word-count-new-only-v1']) {
 const body = { mode: 'free_conversation', interactionMode: 'conversation', targetUserMessageCount: 2, vocabularyModel: 'surface-v1', ...(policy ? {vocabularyPolicy:policy}: {}) };
 const started = performance.now();
 const response = await fetch('http://127.0.0.1:3000/api/conversations/start', {method:'POST',headers:{Authorization:`Bearer ${login.session.access_token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(180000)});
 const json = await response.json();
 evidence.requests.push({body,status:response.status,durationMs:performance.now()-started,response:json});
 if (response.ok && json.conversation?.id) {
  const conversation = unwrap(await db.from('conversations').select('id,user_id,status').eq('id',json.conversation.id).eq('user_id',manifest.userId).single());
  manifest.conversationId=conversation.id;
  evidence.sessions=unwrap(await db.from('practice_sessions').select('id,configuration_json').eq('conversation_id',conversation.id).eq('user_id',manifest.userId));
  fs.writeFileSync(`${dir}/fixture-manifest.json`,JSON.stringify(manifest,null,2)+'\n');
 }
 fs.writeFileSync(`${dir}/real-policy-start-probe.json`,JSON.stringify(evidence,null,2)+'\n');
}
console.log(JSON.stringify({statuses:evidence.requests.map(r=>r.status),conversationId:manifest.conversationId}));
