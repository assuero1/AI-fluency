// Only the identity named by the round08 manifest. Explicit fixture-only SQL marker workaround.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { readEnv, required, assertQaEnvironment } from './qa-env.mjs';
import { getSupabaseAdmin } from './lib/supabase-admin.mjs';
const stamp=new Date().toISOString().replaceAll(':','-');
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
for(const [name,path,method,body] of [
 ['end',`/api/conversations/${conv.id}/end`,'POST',{}],
 ['input',`/api/conversations/${conv.id}/vocabulary/candidates?mode=input`,'GET'],
 ['known-candidates',`/api/conversations/${conv.id}/vocabulary/candidates`,'POST',{newCandidateIds:[],includeNewSenses:false,vocabularyModel:'surface-v1'}],
 ['context',`/api/conversations/${conv.id}`,'GET'],
]){
 const started=performance.now();const res=await fetch('http://127.0.0.1:3000'+path,{method,headers:{Authorization:`Bearer ${login.session.access_token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});
 const data=await res.json();fs.writeFileSync(`${dir}/completed-${name}-${stamp}.json`,JSON.stringify({runId:m.runId,status:res.status,durationMs:performance.now()-started,serverTiming:res.headers.get('server-timing'),data},null,2)+'\n');
 console.log(JSON.stringify({name,status:res.status}));
}
