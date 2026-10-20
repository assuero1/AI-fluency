// Real provider QA: isolated synthetic accounts, no messages/emails sent to people.
// Usage: node scripts/verify-multilingual-learning.mjs [--env .env.qa.local] [--pair es:ja]
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { assertQaEnvironment, readEnv, required } from './qa-env.mjs';
import { startQaServer, stopQaServer, establishedQaProviderOverrides } from './qa-test-runtime.mjs';

const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const envPath = argument('--env', '.env.qa.local');
const env = readEnv(envPath);
assertQaEnvironment(env);
const url = required(env, 'SUPABASE_URL').replace(/\/+$/, '');
const service = required(env, 'SUPABASE_SERVICE_ROLE_KEY');
const anon = required(env, 'SUPABASE_ANON_KEY');
const admin = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
const natives = ['pt-BR', 'es', 'en'];
const targets = ['en', 'es', 'fr', 'it', 'ja', 'zh', 'hi'];
const names = { en:'Inglês', es:'Espanhol', fr:'Francês', it:'Italiano', ja:'Japonês', zh:'Chinês', hi:'Hindi' };
const pairs = natives.flatMap(native => targets.filter(target => target !== native).map(target => [native, target]));
assert.equal(pairs.length, 19);
const extended = process.argv.includes("--extended");
const legacy = process.argv.includes('--legacy');
const remoteBaseUrl = argument('--base-url', null);
if (remoteBaseUrl) { const destination = new URL(remoteBaseUrl); assert(destination.protocol === 'https:' && ['talkito-mu.vercel.app', 'talkito-assueros-projects.vercel.app'].includes(destination.hostname), 'Only established production aliases allowed'); }
const selected = argument('--pair', null);
const fromPair = argument('--from', null);
const runPairs = selected ? pairs.filter(pair => selected.split(',').includes(pair.join(':'))) : fromPair ? pairs.slice(pairs.findIndex(pair => pair.join(':') === fromPair)) : pairs;
if (fromPair) assert(pairs.some(pair => pair.join(':') === fromPair), 'Unknown starting language pair');
assert(runPairs.length, 'Unknown language pair');
if (legacy) assert(runPairs.every(([native]) => native === 'pt-BR'), 'Legacy QA is Portuguese only');
const runId = `qa-native-${Date.now()}`;
const evidence = { runId, startedAt: new Date().toISOString(), pairs: [], cleanup: 'pending', semanticReview: 'pending', acousticQA: 'not performed by this API harness' };
const requestAbort = new AbortController();
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopping = true; requestAbort.abort(); });
const checkpoint = () => {
  const directory = 'docs/mobile/evidence/2026-10-10-native-language';
  fs.mkdirSync(directory, {recursive:true});
  fs.writeFileSync(`${directory}/${runId}.json`, JSON.stringify(evidence, null, 2));
};
const accounts = [];
let server;
fs.mkdirSync('.qa-fixtures', { recursive: true });
const manifest = `.qa-fixtures/${runId}.json`;
const save = () => fs.writeFileSync(manifest, JSON.stringify({ runId, accounts: accounts.map(({ authId, userId }) => ({ authId, userId })) }, null, 2), { mode: 0o600 });
async function remote(path, method = 'GET', body, headers = admin) {
  const response = await fetch(`${url}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`QA database ${method} ${path.split('?')[0]}: ${response.status} ${data?.code ?? ''}`);
  return data;
}
async function account(native, target) {
  const email = `${runId}-${native.toLowerCase()}-${target}@qa.local`;
  const password = `${crypto.randomBytes(24).toString('base64url')}!9a`;
  const created = await remote('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
  const owner = { authId: created.id };
  accounts.push(owner); save();
  const session = await remote('/auth/v1/token?grant_type=password', 'POST', { email, password }, { apikey: anon, 'Content-Type':'application/json' });
  const [user] = await remote(`/rest/v1/users?auth_user_id=eq.${owner.authId}&select=id`);
  assert(user?.id); owner.userId = user.id; save();
  await remote(`/rest/v1/users?id=eq.${user.id}`, 'PATCH', { native_language_expansion_enabled: true });
  let version = 1;
  const headers = () => ({ Authorization: `Bearer ${session.access_token}`, 'Content-Type':'application/json', ...(legacy ? {} : { 'X-Talkito-Learning-Contract':'2', 'X-Talkito-Language-Settings-Version':String(version), 'X-Talkito-Interface-Locale':native === 'es' ? 'es-ES' : native === 'en' ? 'en-US' : 'pt-BR' }) });
  const api = async (path, body, expected = 200, override, method) => {
    for (let retry = 0; retry < 4; retry++) {
      const response = await fetch(`${server.baseUrl}${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: override ?? headers(), ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.any([AbortSignal.timeout(120_000), requestAbort.signal]) });
      const data = await response.json();
      if (response.status === 429 && retry < 3) {
        const seconds = Math.max(1, Number(response.headers.get('retry-after')) || 60);
        console.log(`QA ${native}/${target}: respecting rate limit (${seconds}s)`);
        await delay(seconds * 1000, undefined, { signal: requestAbort.signal });
        continue;
      }
      if (response.status !== expected) { evidence.lastFailedResponse = { native, target, path, status: response.status, data }; checkpoint(); }
      assert.equal(response.status, expected, `${native}/${target} ${path}: ${data.code ?? data.error ?? 'unexpected status'}`);
      return data;
    }
  };
  return { owner, api, headers, setVersion: value => { version = value; } };
}
async function cleanOwner(owner) {
  if (owner.userId) {
    const uid = owner.userId;
    const tables = JSON.parse(fs.readFileSync('lib/supabase/tables.json', 'utf8')).tables;
    const rows = new Map();
    // Gather only owned IDs before deleting parents with SET NULL foreign keys.
    for (const table of tables) {
      if (table.fkColumns?.user_id === 'users') rows.set(table.tableName, await remote(`/rest/v1/${table.tableName}?user_id=eq.${uid}&select=id`));
    }
    const childParents = [['messages','conversation_id','conversations'],['corrections','conversation_id','conversations'],['word_occurrences','word_id','words'],['word_usage_summaries','word_id','words'],['flashcard_attempts','practice_session_id','practice_sessions'],['flashcards','practice_session_id','practice_sessions']];
    for (const [table, column, parent] of childParents) {
      const ids = (rows.get(parent) ?? []).map(row => row.id);
      if (ids.length) await remote(`/rest/v1/${table}?${column}=in.(${ids.join(',')})`, 'DELETE');
    }
    for (const table of ['new_words_content_inventory','new_words_inventory_jobs','new_words_generation_jobs','flashcard_cloze_cache']) await remote(`/rest/v1/${table}?user_id=eq.${uid}`, 'DELETE');
    for (const [table, records] of [...rows].reverse()) if (records.length) await remote(`/rest/v1/${table}?id=in.(${records.map(row => row.id).join(',')})`, 'DELETE');
  }
  await remote(`/auth/v1/admin/users/${owner.authId}`, 'DELETE');
}
const recoverRun = argument('--recover', null);
if (recoverRun) {
  assert(/^qa-native-\d+$/.test(recoverRun), 'Invalid synthetic fixture run');
  const saved = JSON.parse(fs.readFileSync(`.qa-fixtures/${recoverRun}.json`, 'utf8'));
  assert.equal(saved.runId, recoverRun);
  for (const owner of saved.accounts) {
    const existing = await remote(`/auth/v1/admin/users/${owner.authId}`);
    assert(existing.email?.startsWith(`${recoverRun}-`) && existing.email.endsWith('@qa.local'), 'Recovery requires an owned synthetic account');
    await cleanOwner(owner);
  }
  fs.writeFileSync(`.qa-fixtures/${recoverRun}.json`, JSON.stringify({ ...saved, cleanup: 'passed', recoveredAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  console.log(`Recovered ${saved.accounts.length} isolated synthetic accounts for ${recoverRun}.`);
  process.exit(0);
}
try {
  // Health check uses the existing QA session; expansion is enabled only in this local process.
  const { qaAuthCookieHeader } = await import('./qa-test-runtime.mjs');
  const cookie = await qaAuthCookieHeader(env);
  const providerOverrides = establishedQaProviderOverrides(env);
  server = remoteBaseUrl ? { baseUrl:remoteBaseUrl.replace(/\/$/, '') } : await startQaServer(Number(argument('--port', '3017')), envPath, { headers: { cookie }, healthPath:'/login', logPath:argument('--log', '/private/tmp/native-matrix-server.log'), envOverrides: { ...providerOverrides, NATIVE_LANGUAGE_EXPANSION_ENABLED:'true' } });
  for (const [native, target] of runPairs) {
    if (stopping) throw new Error("QA stopped; owned fixture cleanup follows");
    console.log(`QA ${native}/${target}: starting`);
    const { owner, api, headers, setVersion } = await account(native, target);
    const result = { native, target, assertions: [], samples: {} };
    evidence.pairs.push(result);
    checkpoint();
    const onboarding = await api('/api/onboarding', { ...(legacy ? {} : { native_language_code:native, expectedLanguageSettingsVersion:1 }), language_code:target, language_name:names[target], level:'Iniciante', name:`${runId} synthetic learner` }, 201);
    setVersion(onboarding.user.fields.language_settings_version);
    assert.equal(onboarding.user.fields.native_language_code, native);
    result.assertions.push('atomic onboarding');
    if (legacy) { const bootstrap = await api('/api/profile'); assert.equal(bootstrap.profile.user.nativeLanguageCode, 'pt-BR'); result.samples.legacyBootstrap = bootstrap; result.assertions.push('legacy profile/bootstrap without contract headers'); }
    const conversation = await api('/api/conversations/start', { mode:'free_conversation', title:'Synthetic QA daily routine' }, 201);
    const id = conversation.conversation.id;
    assert.equal(conversation.conversation.fields.native_language_code, native);
    if (extended) {
      const greetings = { en:'Hello, I am learning. Yesterday I go to school.', es:'Hola, estoy aprendiendo. Ayer yo ir a la escuela.', fr:'Bonjour, je apprends. Hier je aller à école.', it:'Ciao, io imparo. Ieri io andare a scuola.', ja:'こんにちは。昨日、学校に行きます。', zh:'你好。我昨天去学校。', hi:'नमस्ते। मैं सीख रहा हूँ।' };
      const message = await api(`/api/conversations/${id}/messages`, { text:greetings[target], clientRequestId:crypto.randomUUID() }, 201);
      result.samples.conversation = message;
      const translation = await api('/api/translate', { text:message.assistantMessage.fields.text, sourceLanguage:target, conversationId:id, messageId:message.assistantMessage.id });
      assert.equal(translation.targetLanguage, native);
      result.samples.linkedTranslation = translation;
      result.assertions.push('real conversation and owned auxiliary translation');
    }
    const teacher = await api(`/api/conversations/${id}/teacher/messages`, { text:'Explain how to introduce myself, with one short example.', clientRequestId:crypto.randomUUID() }, 201);
    result.samples.teacher = teacher.assistantMessage?.fields?.text ?? teacher;
    if (native !== 'pt-BR') await api(`/api/conversations/${id}/teacher/messages`, undefined, 409, { Authorization:headers().Authorization });
    result.assertions.push('conversation snapshot and legacy guard');
    if (process.argv.includes('--conversation-only')) { checkpoint(); console.log(`QA ${native}/${target}: conversation-only passed ${result.assertions.length} assertions`); continue; }
    await api('/api/practice/new-words', { count:1 }, 201);
    let deck;
    const deadline = Date.now() + 180_000;
    do {
      deck = (await api('/api/practice/new-words')).activeSession;
      if (deck?.failed) throw new Error(`${native}/${target}: new words generation failed`);
      if (deck && !deck.preparing) break;
      await delay(1500, undefined, { signal: requestAbort.signal });
    } while (Date.now() < deadline);
    assert(deck?.sentences?.length > 0, 'New words deck readiness');
    result.generatedSentenceCount = deck.sentences.length; // Existing two-round generation permits partial decks; exercise every persisted sentence.
    assert.equal(deck.nativeLanguageCode, native);
    result.samples.words = deck.words;
    result.samples.sentences = deck.sentences;
    checkpoint();
    for (const sentence of deck.sentences) {
      const attempt = { sessionId:deck.sessionId, sentenceId:sentence.id, clientAttemptId:crypto.randomUUID(), userTranslation:extended && sentence === deck.sentences[0] ? "zzzz" : sentence.translation };
      const judged = await api('/api/practice/new-words/judge', attempt, 201);
      const repeat = await api('/api/practice/new-words/judge', attempt, 201);
      assert.deepEqual(repeat.attempt, judged.attempt);
      if (attempt.userTranslation === 'zzzz') {
        assert.equal(judged.attempt.judgment.verdict, 'incorrect');
        result.samples.aiJudgment = judged.attempt.judgment;
      } else assert(['correct','acceptable'].includes(judged.attempt.judgment.verdict));
    }
    const completion = { sessionId:deck.sessionId, clientCompletionId:crypto.randomUUID() };
    await api('/api/practice/new-words/complete', completion);
    await api('/api/practice/new-words/complete', completion);
    result.assertions.push('new words generation, exact judgment, attempt/completion replay');
    if (process.argv.includes('--through-new-words')) { checkpoint(); console.log(`QA ${native}/${target}: new-words recheck passed ${result.assertions.length} assertions`); continue; }
    const types = new Set();
    for (let round = 0; round < 40 && types.size < 4; round++) {
      if (stopping) throw new Error("QA stopped; owned fixture cleanup follows");
      // Only synthetic QA words: put the sense into the equal-weight stage to exercise all four types.
      await remote(`/rest/v1/word_senses?user_id=eq.${owner.userId}`, 'PATCH', { review_state:'difficult' });
      await remote(`/rest/v1/words?user_id=eq.${owner.userId}`, 'PATCH', { review_state:'difficult' });
      const cards = await api('/api/practice/flashcards', { criterion:'least_used', count:2 }, 201);
      for (const card of cards.cards) {
        types.add(card.type);
        result.samples[`card-${card.type}`] = card;
        checkpoint();
        await api('/api/practice/flashcards/attempt', {sessionId:cards.sessionId, clientAttemptId:crypto.randomUUID(), cardId:card.id, presentationNumber:1, userAnswer:card.expectedAnswer, rating:'good', forgot:false, usedSpeech:false, responseTimeMs:1200}, 201);
      }
      await api('/api/practice/flashcards/complete', {sessionId:cards.sessionId,clientCompletionId:crypto.randomUUID(),answers:[]});
    }
    assert.equal(types.size, 4, 'All four card types must be exercised');
    result.assertions.push(...[...types].sort());
    const vocabulary = await api('/api/words');
    assert(vocabulary.words.length);
    await api(`/api/words/${vocabulary.words[0].id}`);
    const exported = await api('/api/export');
    assert.equal(exported.schemaVersion, 4);
    assert.equal(exported.user.id, owner.userId);
    assert.equal(exported.user.fields.native_language_code, native);
    result.assertions.push('vocabulary/detail/export');
    if (extended) {
      const before = await remote(`/rest/v1/word_senses?user_id=eq.${owner.userId}&select=id,sense_key,review_state,review_interval_days,last_reviewed_at,review_due_at`);
      let settingsVersion = onboarding.user.fields.language_settings_version;
      for (const next of ['pt-BR','es','en','pt-BR']) {
        const changed = await api('/api/profile', { nativeLanguageCode:next, expectedLanguageSettingsVersion:settingsVersion }, 200, undefined, 'PATCH');
        settingsVersion = changed.languageSettingsVersion;
        setVersion(settingsVersion);
        const original = await api(`/api/conversations/${id}/teacher/messages`);
        assert(original);
        const linked = await api('/api/translate', { text:'Hello', sourceLanguage:'en', conversationId:id });
        assert.equal(linked.targetLanguage, native);
        await api('/api/words');
      }
      const after = await remote(`/rest/v1/word_senses?user_id=eq.${owner.userId}&select=id,sense_key,review_state,review_interval_days,last_reviewed_at,review_due_at`);
      assert.deepEqual(after.sort((a,b)=>a.id.localeCompare(b.id)), before.sort((a,b)=>a.id.localeCompare(b.id)));
      result.assertions.push('PT/ES/EN/PT preference changes preserve original conversation and SRS');
    }
    result.status = 'passed';
    fs.mkdirSync('docs/mobile/evidence/2026-10-10-native-language', { recursive:true });
    fs.writeFileSync(`docs/mobile/evidence/2026-10-10-native-language/${runId}.json`, JSON.stringify(evidence, null, 2));
    console.log(`QA ${native}/${target}: passed ${result.assertions.length} assertions`);
  }
} catch (error) {
  evidence.error = error.message;
  const owner = accounts.at(-1);
  if (owner?.userId) {
    try {
      evidence.failedSyntheticVocabulary = await remote(`/rest/v1/words?user_id=eq.${owner.userId}&select=lemma,display_text,translation,translation_locale,part_of_speech`);
      evidence.failedSyntheticSenses = await remote(`/rest/v1/word_senses?user_id=eq.${owner.userId}&select=translation,translation_locale,part_of_speech,example_sentence`);
    } catch { evidence.fixtureDiagnostic = 'unavailable'; }
  }
  process.exitCode = 1;
} finally {
  if (server?.child) await stopQaServer(server.child);
  const failures = [];
  for (const owner of accounts) try { await cleanOwner(owner); } catch (error) { failures.push({ authId:owner.authId, error:error.message }); }
  evidence.cleanup = failures.length ? failures : 'passed';
  if (failures.length) process.exitCode = 1;
  evidence.finishedAt = new Date().toISOString();
  const directory = 'docs/mobile/evidence/2026-10-10-native-language';
  fs.mkdirSync(directory, {recursive:true});
  fs.writeFileSync(`${directory}/${runId}.json`, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({runId, pairs:evidence.pairs.length,error:evidence.error,cleanup:evidence.cleanup}));
}
