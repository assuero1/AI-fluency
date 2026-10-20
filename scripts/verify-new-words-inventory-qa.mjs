import { execFileSync } from 'node:child_process';
import { createFixture, qaAuthCookieHeader, readFixture, recoverFixture, startQaServer, stopQaServer } from './qa-test-runtime.mjs';
import { assertQaEnvironment, readEnv } from './qa-env.mjs';
import { dbDelete, dbList, getSupabaseAdmin } from './lib/supabase-admin.mjs';

const envPath = '.env.qa.local';
const env = readEnv(envPath);
assertQaEnvironment(env);
execFileSync(process.execPath, ['scripts/qa-verify-empty.mjs', '--env', envPath], { stdio: 'pipe' });
const db = getSupabaseAdmin(env);
let runId;
let server;
let userId;
let profileId;
try {
  runId = createFixture(envPath);
  const fixture = readFixture(runId);
  userId = fixture.records.TEABLE_USERS_TABLE_ID[0];
  profileId = fixture.records.TEABLE_LANGUAGE_PROFILES_TABLE_ID[0];
  const completedConversationId = fixture.records.TEABLE_CONVERSATIONS_TABLE_ID[1];
  const cookie = await qaAuthCookieHeader(env);
  server = await startQaServer(3018, envPath, { headers: { cookie } });
  const request = async (path, body) => {
    const response = await fetch(`${server.baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, payload: await response.json().catch(() => ({})) };
  };
  const ended = await request(`/api/conversations/${completedConversationId}/end`, {});
  if (ended.status !== 201) throw new Error(`conversation end failed: ${ended.status}`);

  let available = 0;
  for (const deadline = Date.now() + 120000; Date.now() < deadline;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const { data: jobs, error: jobError } = await db.from('new_words_inventory_jobs')
      .select('lease_id,next_allowed_at').eq('user_id', userId).eq('language_profile_id', profileId);
    if (jobError) throw new Error(`inventory job query failed: ${jobError.message}`);
    const job = jobs?.[0];
    if (job && !job.lease_id && new Date(job.next_allowed_at).getTime() > Date.now()) {
      const { count, error } = await db.from('new_words_content_inventory').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('language_profile_id', profileId).is('reserved_session_id', null);
      if (error) throw new Error(`inventory count failed: ${error.message}`);
      available = count ?? 0;
      break;
    }
  }
  if (!available) throw new Error('inventory warm completed without an accepted word or did not finish');

  const tapAt = performance.now();
  const opened = await request('/api/practice/new-words', { count: 3 });
  if (opened.status !== 201) throw new Error(`new words start failed: ${opened.status}`);
  const sessionId = opened.payload.sessionId;
  let active;
  for (const deadline = Date.now() + 120000; Date.now() < deadline;) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const snapshot = await request('/api/practice/new-words');
    const candidate = snapshot.payload.activeSession;
    if (candidate?.sessionId === sessionId && !candidate.preparing) { active = candidate; break; }
  }
  if (!active || active.failed) throw new Error('new words session did not activate');
  const { data: events, error: eventsError } = await db.from('app_events').select('payload')
    .eq('user_id', userId).eq('event_name', 'new_words_generation_completed');
  if (eventsError) throw new Error(`generation event query failed: ${eventsError.message}`);
  const generation = events?.find((event) => event.payload?.session_id === sessionId)?.payload;
  if (!generation || !(generation.cache_valid > 0)) throw new Error('session did not use validated inventory');
  const { data: generationJob, error: generationJobError } = await db.from('new_words_generation_jobs')
    .select('stage,lease_id,attempts').eq('session_id', sessionId).single();
  if (generationJobError || generationJob?.stage !== 'active' || generationJob.lease_id || generationJob.attempts !== 1) {
    throw new Error('generation job did not finish atomically with the active session');
  }
  console.log(JSON.stringify({ ok: true, available_before_start: available,
    cache_reserved: generation.cache_reserved, cache_valid: generation.cache_valid,
    first_card_ms: Math.round(performance.now() - tapAt), cards: active.sentences.length,
    generation_job: generationJob.stage, generation_attempts: generationJob.attempts }));
} finally {
  if (server) await stopQaServer(server.child);
  if (userId) {
    const senses = await dbList(env, 'TEABLE_WORD_SENSES_TABLE_ID');
    for (const sense of senses.filter((row) => row.fields?.user_id === userId)) {
      await dbDelete(env, 'TEABLE_WORD_SENSES_TABLE_ID', sense.id);
    }
  }
  if (runId) recoverFixture(runId, envPath);
  if (userId && profileId) {
    const [inventory, jobs, generationJobs] = await Promise.all([
      db.from('new_words_content_inventory').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('new_words_inventory_jobs').select('user_id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('new_words_generation_jobs').select('session_id', { count: 'exact', head: true }).eq('user_id', userId),
    ]);
    if (inventory.error || jobs.error || generationJobs.error || inventory.count || jobs.count || generationJobs.count) {
      throw new Error('inventory fixture cleanup was incomplete');
    }
  }
}
