// Only the identity named by the round08 manifest. Explicit fixture-only SQL marker workaround.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';
import { getSupabaseAdmin } from './lib/supabase-admin.mjs';
const dir='docs/verification/auditoria-integral/evidencias/rodada08-mobile';
const m=JSON.parse(fs.readFileSync(`${dir}/fixture-manifest.json`,'utf8'));
const c=JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round08-credentials.json','utf8'));
const env=readEnv('.env.qa.local');assertQaEnvironment(env);
if(m.projectRef!=='wrxnyfjqpniaucjdkobc'||!/^mobile-round08-[0-9a-f-]{36}$/.test(m.runId)||c.runId!==m.runId||m.cleanup!=='pending')throw Error('Scope');
const unwrap=r=>{if(r.error)throw Error(r.error.message);return r.data;};
const db=createClient(env.SUPABASE_URL,required(env,'SUPABASE_ANON_KEY',['NEXT_PUBLIC_SUPABASE_ANON_KEY']),{auth:{persistSession:false}});
const login=unwrap(await db.auth.signInWithPassword(c));
const u=unwrap(await db.auth.getUser()).user;if(u.id!==m.authId||u.user_metadata?.audit_run_id!==m.runId)throw Error('Identity');
const own=unwrap(await db.from('users').select('id').eq('auth_user_id',u.id).single());if(own.id!==m.userId)throw Error('User');
const conv=unwrap(await db.from('conversations').select('id,user_id').eq('id',m.conversationId).eq('user_id',m.userId).single());
const session=unwrap(await db.from('practice_sessions').select('id,configuration_json').eq('conversation_id',conv.id).eq('user_id',m.userId).single());
const before=typeof session.configuration_json==='string'?JSON.parse(session.configuration_json):session.configuration_json;if(before.vocabularyPolicy)throw Error('Already patched');
const after={...before,vocabularyPolicy:'word-count-new-only-v1'};
const admin=getSupabaseAdmin(env);
unwrap(await admin.from('practice_sessions').update({configuration_json:after}).eq('id',session.id).eq('user_id',m.userId));
fs.writeFileSync(`${dir}/mixed-policy-fixture-delta.json`,JSON.stringify({runId:m.runId,conversationId:conv.id,sessionId:session.id,before,after,caveat:'Fixture-only workaround. Does not prove atomic SQL creation; live migration is pending.'},null,2)+'\n');
const rows=unwrap(await db.from('messages').select('id,role,text').eq('conversation_id',conv.id).eq('user_id',m.userId));
if(rows.some(row=>row.role==='user'))throw Error('Existing learner messages; refusing seed');
const at=new Date().toISOString();
const seeded=unwrap(await admin.from('messages').insert([{user_id:m.userId,conversation_id:conv.id,role:'user',text:'book apple apple',transcript_text:'book apple apple',language_detected:'en',tokens_used:0,channel:'practice',created_at:at}]).select('id'));
m.created.push(...seeded.map(row=>({table:'messages',id:row.id})));fs.writeFileSync(`${dir}/fixture-manifest.json`,JSON.stringify(m,null,2)+'\n');
for(const [name,path,method,body] of [
 ['input',`/api/conversations/${conv.id}/vocabulary/candidates?mode=input`,'GET'],
 ['known-candidates',`/api/conversations/${conv.id}/vocabulary/candidates`,'POST',{newCandidateIds:[],includeNewSenses:false,vocabularyModel:'surface-v1'}],
 ['context',`/api/conversations/${conv.id}`,'GET'],
]){
 const started=performance.now();const res=await fetch('http://127.0.0.1:3000'+path,{method,headers:{Authorization:`Bearer ${login.session.access_token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});
 const data=await res.json();fs.writeFileSync(`${dir}/mixed-${name}.json`,JSON.stringify({runId:m.runId,status:res.status,durationMs:performance.now()-started,serverTiming:res.headers.get('server-timing'),data},null,2)+'\n');
 console.log(JSON.stringify({name,status:res.status}));
}
