// Read-only product smoke, strictly the synthetic identity allocated by round08.
import fs from 'node:fs';
import {createClient} from '@supabase/supabase-js';
import {readEnv,required,assertQaEnvironment} from './qa-env.mjs';
const directory='docs/verification/auditoria-integral/evidencias/rodada08-mobile';
const manifest=JSON.parse(fs.readFileSync(`${directory}/fixture-manifest.json`,'utf8'));
const credentials=JSON.parse(fs.readFileSync('/private/tmp/talkito-mobile-round08-credentials.json','utf8'));
if(manifest.projectRef!=='wrxnyfjqpniaucjdkobc'||!/^mobile-round08-[0-9a-f-]{36}$/.test(manifest.runId)||credentials.runId!==manifest.runId||credentials.email!==`${manifest.runId}@example.com`||manifest.cleanup!=='pending')throw Error('Fixture scope mismatch');
const env=readEnv('.env.qa.local');assertQaEnvironment(env);
const client=createClient(required(env,'SUPABASE_URL'),required(env,'SUPABASE_ANON_KEY',['NEXT_PUBLIC_SUPABASE_ANON_KEY']),{auth:{persistSession:false}});
const {data,error}=await client.auth.signInWithPassword(credentials);if(error)throw error;
if(data.user.id!==manifest.authId||data.user.user_metadata.audit_run_id!==manifest.runId)throw Error('Identity mismatch');
const probe=JSON.parse(fs.readFileSync(`${directory}/real-policy-start-probe.json`,'utf8'));
const conversation=probe.requests[0].response.conversation;
if(probe.runId!==manifest.runId||conversation.fields.user_id!==manifest.userId)throw Error('Conversation scope mismatch');
const seed=JSON.parse(fs.readFileSync(`${directory}/curriculum-seed.json`,'utf8'));
if(seed.runId!==manifest.runId||seed.book.user_id!==manifest.userId)throw Error('Word scope mismatch');
const result={at:new Date().toISOString(),deployment:process.argv[2],runId:manifest.runId,checks:[]};
if(!/^dpl_[A-Za-z0-9]+$/.test(result.deployment??''))throw Error('Specify deployment ID');
async function api(path){
 const t=performance.now();const response=await fetch(`https://talkito-mu.vercel.app${path}`,{headers:{Authorization:`Bearer ${data.session.access_token}`},signal:AbortSignal.timeout(60000)});
 return {status:response.status,durationMs:performance.now()-t,body:path==='/login'?null:await response.json()};
}
let response=await api('/login');result.checks.push({path:'/login',status:response.status,durationMs:response.durationMs});
if(response.status!==200)throw Error('Login unavailable');
response=await api(`/api/mobile/chat?conversationId=${conversation.id}`);
let valid=response.body.vocabularyPolicy==='word-count-new-only-v1'&&response.body.context?.conversation?.fields?.user_id===manifest.userId;
result.checks.push({path:'/api/mobile/chat',status:response.status,durationMs:response.durationMs,policy:response.body.vocabularyPolicy,ownership:valid});
if(response.status!==200||!valid)throw Error('Mobile policy mismatch');
response=await api(`/api/words/${seed.book.id}?includeSenseUsageDates=1`);
valid=response.status===200&&response.body.word?.unassignedChatUses===3;
result.checks.push({path:'/api/words/:fixtureBook',status:response.status,durationMs:response.durationMs,unassignedChatUses:response.body.word?.unassignedChatUses,expectedGeneralUses:3,passed:valid});
if(!valid)throw Error('General usage mismatch');
fs.writeFileSync('docs/verification/auditoria-integral/evidencias/rodada08-vocabulario-hibrido/production-smoke.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
