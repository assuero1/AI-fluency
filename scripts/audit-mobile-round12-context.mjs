// Strict ownership guard for this disposable round only. Never loads real learners.
import fs from 'node:fs';
import {createClient} from '@supabase/supabase-js';
import {readEnv,required,assertQaEnvironment} from './qa-env.mjs';
import {getSupabaseAdmin} from './lib/supabase-admin.mjs';
export const directory='docs/verification/auditoria-integral/evidencias/rodada12-mobile';
export async function context(){
 const manifest=JSON.parse(fs.readFileSync(`${directory}/fixture-manifest.json`,'utf8'));
 const credentials=JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round12-credentials.json','utf8'));
 const env=readEnv('.env.qa.local');assertQaEnvironment(env);
 if(manifest.projectRef!=='wrxnyfjqpniaucjdkobc'||new URL(env.SUPABASE_URL).hostname!=='wrxnyfjqpniaucjdkobc.supabase.co'||!/^mobile-round12-[0-9a-f-]{36}$/.test(manifest.runId)||manifest.cleanup!=='pending'||credentials.runId!==manifest.runId||credentials.email!==`${manifest.runId}@example.com`)throw Error('Fixture guard');
 const unwrap=r=>{if(r.error)throw Error(r.error.message);return r.data;};
 const admin=getSupabaseAdmin(env);const auth=unwrap(await admin.auth.admin.getUserById(manifest.authId)).user;
 if(auth.email!==credentials.email||auth.user_metadata.audit_run_id!==manifest.runId)throw Error('Auth marker');
 const own=unwrap(await admin.from('users').select('id,auth_user_id,active_language_id').eq('id',manifest.userId).eq('auth_user_id',manifest.authId).single());
 const db=createClient(env.SUPABASE_URL,required(env,'SUPABASE_ANON_KEY',['NEXT_PUBLIC_SUPABASE_ANON_KEY']),{auth:{persistSession:false}});
 const session=unwrap(await db.auth.signInWithPassword(credentials));if(session.user.id!==manifest.authId)throw Error('Session guard');
 const record=rows=>{const current=JSON.parse(fs.readFileSync(`${directory}/fixture-manifest.json`,'utf8'));if(current.runId!==manifest.runId||current.cleanup!=='pending')throw Error('Manifest changed');for(const row of rows)if(!current.created.some(x=>x.table===row.table&&x.id===row.id))current.created.push(row);fs.writeFileSync(`${directory}/fixture-manifest.json`,JSON.stringify(current,null,2)+'\n');};
 const requests=[];
 const api=async(path,method='GET',body)=>{const at=new Date().toISOString(),began=performance.now();const r=await fetch(`https://talkito-mu.vercel.app${path}`,{method,headers:{Authorization:`Bearer ${session.session.access_token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});const data=await r.json();requests.push({path,method,status:r.status,at,durationMs:performance.now()-began,serverTiming:r.headers.get('server-timing')});return {status:r.status,data};};
 const write=(file,data)=>fs.writeFileSync(`${directory}/${file}.json`,JSON.stringify({runId:manifest.runId,at:new Date().toISOString(),...data},null,2)+'\n');
 return {manifest,own,admin,db,unwrap,record,api,requests,write};
}
