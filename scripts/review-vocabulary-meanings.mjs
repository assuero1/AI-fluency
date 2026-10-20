// Explicitly scoped historical audit. Never enumerates accounts or sends complete conversations.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ts from 'typescript';
import { readEnv, required } from './qa-env.mjs';
const option = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const email = option('--email');
const language = option('--language');
if (!email || !language) throw new Error('Explicit --email and --language are required');
const env = readEnv(option('--env', '.env.local'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'talkito-meaning-audit-'));
const url = required(env, 'SUPABASE_URL');
const key = required(env, 'SUPABASE_SERVICE_ROLE_KEY');
process.env.SUPABASE_URL = url; process.env.SUPABASE_SERVICE_ROLE_KEY = key;
const headers = { apikey: key, Authorization: `Bearer ${key}` };
async function query(table, filter) {
 const all = [];
 for (let offset = 0;; offset += 1000) {
  const response = await fetch(`${url}/rest/v1/${table}?${filter}&order=id&offset=${offset}&limit=1000`, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${table}: ${response.status}`);
  const rows = await response.json(); all.push(...rows); if (rows.length < 1000) return all;
 }
}
const authResponse = await fetch(`${url}/auth/v1/admin/users?filter=${encodeURIComponent(email)}&page=1&per_page=1`, {headers});
if (!authResponse.ok) throw new Error('Filtered account lookup failed');
const matched = (await authResponse.json()).users;
if (matched.length !== 1 || matched[0].email !== email) throw new Error('Exact account not found');
const [user] = await query('users', `auth_user_id=eq.${matched[0].id}&select=id`);
if (!user) throw new Error('Account has no learning profile');
const profiles = await query('language_profiles', `user_id=eq.${user.id}&language_code=eq.${encodeURIComponent(language)}&select=id`);
if (profiles.length !== 1) throw new Error('Unique target profile not found');
const [words, allSenses] = await Promise.all([
 query('words', `user_id=eq.${user.id}&language_profile_id=eq.${profiles[0].id}&select=id,lemma,display_text,translation,translation_locale,part_of_speech`),
 query('word_senses', `user_id=eq.${user.id}&select=id,word_id,translation,translation_locale,part_of_speech,example_sentence`),
]);
const senses = allSenses.filter(s => words.some(w => w.id === s.word_id));
let candidates = words.flatMap(word => {
 const rows = senses.filter(s => s.word_id === word.id);
 return (rows.length ? rows : [{ id: `word:${word.id}`, translation: word.translation, translation_locale: word.translation_locale }]).map(sense => ({ recordId: sense.id, wordId: word.id, lemma: word.display_text || word.lemma, translation: sense.translation || '', context: sense.example_sentence || '', partOfSpeech: sense.part_of_speech || word.part_of_speech, nativeLanguage: sense.translation_locale || 'pt-BR' }));
});
const retryReport = option('--retry-report');
if (retryReport) { const pending = new Set(JSON.parse(fs.readFileSync(retryReport, 'utf8')).filter(row => row.verdict !== 'valid').map(row => row.recordId)); candidates = candidates.filter(row => pending.has(row.recordId)); }
fs.writeFileSync(path.join(root, 'inventory.json'), JSON.stringify({ words, senses, candidates }), {mode:0o600});
// Transpile the exact server verifier, replacing only its request-bound adapter.
for (const name of ['meaning-verification', 'meaning-verification-store']) {
 let source = fs.readFileSync(`lib/learning/${name}.ts`, 'utf8').replace(/import ["']server-only["'];/g, '');
 source = source.replace('import { createChatCompletion } from "@/lib/ai/client";', 'import { createChatCompletion } from "./audit-client.mjs";')
  .replace('import { LearningStateError } from "./access";', 'class LearningStateError extends Error { constructor(message, status) { super(message); this.status = status; } }')
  .replace('from "./meaning-verification-store"', 'from "./meaning-verification-store.mjs"')
  .replace("import { getEnv } from '@/lib/env';", 'const getEnv = name => process.env[name]?.trim();');
 fs.writeFileSync(path.join(root, `${name}.mjs`), ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
}
const model = required(env, 'OPENROUTER_AI_MODEL', ['AI_CHAT_MODEL']);
const providers = (env.OPENROUTER_PROVIDERS || '').split(',').filter(Boolean);
// Credentials remain in memory, never written into the generated module.
globalThis.__talkitoAuditCompletion = async (messages, options) => {
 const response = await fetch(`${env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1'}/chat/completions`, {
  method:'POST', headers:{Authorization:`Bearer ${required(env,'OPENROUTER_API_KEY')}`,'Content-Type':'application/json'},
  body:JSON.stringify({model,messages,temperature:0,max_tokens:options.maxTokens,response_format:{type:'json_object'},reasoning:{enabled:false},provider:{...(providers.length?{only:providers,order:providers}:{}),allow_fallbacks:false}}), signal:AbortSignal.timeout(45000),
 });
 if(!response.ok) throw new Error(`Verifier HTTP ${response.status}`);
 return {content:(await response.json()).choices?.[0]?.message?.content || ''};
};
fs.writeFileSync(path.join(root, 'audit-client.mjs'), 'export const createChatCompletion = (...args) => globalThis.__talkitoAuditCompletion(...args);');
const { verifyVocabularyMeanings } = await import(path.join(root, 'meaning-verification.mjs'));
const batches = []; for(let i=0;i<candidates.length;i+=12) batches.push(candidates.slice(i,i+12));
const report=[];let cursor=0;
async function worker(){while(cursor<batches.length){const n=cursor++,batch=batches[n];for(const locale of new Set(batch.map(c=>c.nativeLanguage))){const group=batch.filter(c=>c.nativeLanguage===locale);const payload=group.map((c,i)=>({id:`entry-${n}-${i}`,lemma:c.lemma,translation:c.translation,partOfSpeech:c.partOfSpeech,context:c.context}));const verdicts=await verifyVocabularyMeanings(payload,language,locale,{forceRecheck:!!retryReport});group.forEach((c,i)=>report.push({...c,...verdicts.get(payload[i].id)}));}fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report),{mode:0o600});console.log(`Reviewed ${report.length}/${candidates.length}`)}}
await Promise.all([worker(),worker(),worker()]);
const summary={words:words.length,meanings:report.length,approved:report.filter(c=>c.verdict==='valid').length,quarantined:report.filter(c=>c.verdict!=='valid').length,privateEvidence:root};
fs.writeFileSync(path.join(root,'summary.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
