import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createFixture, qaAuthCookieHeader, readFixture, recoverFixture, startQaServer, stopQaServer } from './qa-test-runtime.mjs';
import { assertQaEnvironment, readEnv } from './qa-env.mjs';
import { dbDelete, dbInsert, dbList, getSupabaseAdmin } from './lib/supabase-admin.mjs';

const envPath = '.env.qa.local';
const env = readEnv(envPath);
assertQaEnvironment(env);
const repeats = Number(process.argv.find((arg) => arg.startsWith('--repeats='))?.split('=')[1] ?? 1);
const flashcardsOnly = process.argv.includes('--flashcards-only');
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 3) throw new Error('--repeats must be 1–3');
execFileSync(process.execPath, ['scripts/qa-verify-empty.mjs', '--env', envPath], { stdio: 'pipe' });

let runId;
let server;
let qaUserId;
const samples = [];
try {
  runId = createFixture(envPath);
  const fixture = readFixture(runId);
  const userId = fixture.records.TEABLE_USERS_TABLE_ID[0];
  qaUserId = userId;
  const profileId = fixture.records.TEABLE_LANGUAGE_PROFILES_TABLE_ID[0];
  const dueAt = new Date(Date.now() - 86400000).toISOString();
  // The standard fixture has 21 words; nine extra synthetic words make a true 30-card run.
  for (let index = 1; index <= 9; index += 1) {
    await dbInsert(env, 'TEABLE_WORDS_TABLE_ID', {
      Name: `QA latency ${index} ${runId}`, user_id: userId, language_profile_id: profileId,
      lemma: `qa-latency-${index}`, display_text: `qa-latency-${index}`,
      translation: `teste-${index}`, part_of_speech: 'noun', familiarity_score: 2,
      total_uses: 1, first_used_at: dueAt, last_used_at: dueAt, review_due_at: dueAt,
    });
  }
  const cookie = await qaAuthCookieHeader(env);
  server = await startQaServer(3016, envPath, { headers: { cookie } });
  const request = async (path, body) => {
    const startedAt = performance.now();
    let response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      response = await fetch(`${server.baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status !== 429 || attempt > 0) break;
      await new Promise((resolve) => setTimeout(resolve, (Number(response.headers.get('Retry-After')) || 60) * 1000));
    }
    const payload = await response.json().catch(() => ({}));
    return { status: response.status, payload, ms: Math.round(performance.now() - startedAt) };
  };
  for (let repeat = 0; repeat < repeats; repeat += 1) {
    for (const count of [10, 30]) {
      const opened = await request('/api/practice/flashcards', { criterion: 'least_used', count });
      if (opened.status !== 201) throw new Error(`flashcards ${count} start failed: ${opened.status}`);
      const { sessionId, cards } = opened.payload;
      if (cards.length !== count) throw new Error(`flashcards ${count} returned ${cards.length} cards`);
      for (const [index, card] of cards.entries()) {
        const attempt = await request('/api/practice/flashcards/attempt', {
          sessionId, clientAttemptId: randomUUID(), cardId: card.id, presentationNumber: 1,
          userAnswer: card.expectedAnswer, rating: 'good', forgot: false, usedSpeech: false,
          responseTimeMs: 1200, audioReplayCount: 0, usedSlowAudio: false, audioFailed: false,
        });
        if (attempt.status !== 201) throw new Error(`flashcard attempt ${index} failed: ${attempt.status}`);
      }
      const clientCompletionId = randomUUID();
      const completed = await request('/api/practice/flashcards/complete', { sessionId, clientCompletionId, answers: [] });
      if (completed.status !== 200) throw new Error(`flashcards ${count} completion failed: ${completed.status}`);
      // Simulate a lost response: the client keeps the operation ID and retries.
      const retry = await request('/api/practice/flashcards/complete', { sessionId, clientCompletionId, answers: [] });
      if (retry.status !== 200 || !isDeepStrictEqual(retry.payload, completed.payload)) {
        throw new Error(`flashcards ${count} completion retry changed the durable result`);
      }
      samples.push({ type: 'flashcards', count, repeat, session_id: sessionId,
        open_ms: opened.ms, complete_ms: completed.ms, retry_ms: retry.ms, cards: cards.length });
    }
    for (const count of flashcardsOnly ? [] : [3, 5, 8]) {
      const tapAt = performance.now();
      const opened = await request('/api/practice/new-words', { count });
      if (opened.status !== 201) throw new Error(`new words ${count} start failed: ${opened.status}`);
      const sessionId = opened.payload.sessionId;
      let active;
      let polls = 0;
      for (const deadline = Date.now() + 180000; Date.now() < deadline;) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const snapshot = await request('/api/practice/new-words');
        polls += 1;
        const candidate = snapshot.payload.activeSession;
        if (candidate?.sessionId === sessionId && !candidate.preparing) { active = candidate; break; }
      }
      const firstCardMs = Math.round(performance.now() - tapAt);
      if (!active || active.failed) {
        samples.push({ type: 'new_words', count, repeat, session_id: sessionId,
          start_response_ms: opened.ms, first_card_ms: firstCardMs,
          polls, status: active?.failed ? 'failed' : 'timeout' });
        continue;
      }
      for (const sentence of active.sentences) {
        const attempt = await request('/api/practice/new-words/judge', {
          sessionId, clientAttemptId: randomUUID(), sentenceId: sentence.id,
          userTranslation: sentence.translation, responseTimeMs: 1200, usedSpeech: false,
          audioReplayCount: 0, usedSlowAudio: false, audioFailed: false,
        });
        if (attempt.status !== 201) throw new Error(`new words ${count} attempt failed: ${attempt.status}`);
      }
      const clientCompletionId = randomUUID();
      const completed = await request('/api/practice/new-words/complete', { sessionId, clientCompletionId });
      if (completed.status !== 200) throw new Error(`new words ${count} completion failed: ${completed.status}`);
      const retry = await request('/api/practice/new-words/complete', { sessionId, clientCompletionId });
      if (retry.status !== 200 || !isDeepStrictEqual(retry.payload, completed.payload)) {
        throw new Error(`new words ${count} completion retry changed the durable result`);
      }
      samples.push({ type: 'new_words', count, repeat, session_id: sessionId,
        start_response_ms: opened.ms, first_card_ms: firstCardMs,
        complete_ms: completed.ms, retry_ms: retry.ms, polls,
        cards: active.sentences.length, words: active.words.length, status: 'completed' });
    }
  }
  const { data: learningEvents, error: generationError } = await getSupabaseAdmin(env)
    .from('app_events').select('event_name,payload').eq('user_id', userId)
    .in('event_name', ['flashcard_generation_completed', 'new_words_generation_completed',
      'flashcard_practice_completed', 'new_words_session_completed']);
  if (generationError) throw new Error(`Generation telemetry query failed: ${generationError.message}`);
  const eventsBySession = new Map((learningEvents ?? [])
    .filter((event) => event.event_name.endsWith('_generation_completed'))
    .map((event) => [event.payload?.session_id, event.payload]));
  for (const sample of samples) {
    const event = eventsBySession.get(sample.session_id);
    if (event) {
      sample.server_generation_ms = event.duration_ms;
      sample.server_stages_ms = event.stages;
      sample.ai_calls = event.ai_calls;
      sample.ai_tokens = event.ai_tokens;
      if (event.cloze_cache_hit !== undefined) sample.cloze_cache_hit = event.cloze_cache_hit;
      if (event.cloze_cache_miss !== undefined) sample.cloze_cache_miss = event.cloze_cache_miss;
      if (event.fallback_used !== undefined) sample.fallback_used = event.fallback_used;
      if (event.rejection_reasons) sample.rejection_reasons = event.rejection_reasons;
    }
    if (sample.status !== 'timeout' && sample.status !== 'failed') {
      sample.completion_events = (learningEvents ?? []).filter((item) => item.payload?.session_id === sample.session_id
        && item.event_name === (sample.type === 'flashcards' ? 'flashcard_practice_completed' : 'new_words_session_completed')).length;
      if (sample.completion_events !== 1) throw new Error(`${sample.type} ${sample.count} emitted ${sample.completion_events} completion events`);
    }
  }
  const grouped = new Map();
  for (const sample of samples) {
    const key = `${sample.type}:${sample.count}`;
    grouped.set(key, [...(grouped.get(key) ?? []), sample]);
  }
  const distributions = [...grouped.values()]
    .map((group) => {
      const sorted = [...group].sort((a, b) =>
        (a.open_ms ?? a.first_card_ms) - (b.open_ms ?? b.first_card_ms));
      const durations = sorted.map((sample) => sample.open_ms ?? sample.first_card_ms);
      const completions = group.map((sample) => sample.complete_ms).filter(Number.isFinite).sort((a, b) => a - b);
      const percentile = (values, fraction) => values.length ? values[Math.max(0, Math.ceil(values.length * fraction) - 1)] : null;
      return { type: group[0].type, count: group[0].count, samples: group.length,
        open_p50_ms: percentile(durations, 0.5), open_p95_ms: percentile(durations, 0.95),
        complete_p50_ms: percentile(completions, 0.5), complete_p95_ms: percentile(completions, 0.95),
        failures: group.filter((sample) => sample.status === 'failed' || sample.status === 'timeout').length };
    });
  console.log(JSON.stringify({ ok: true, samples, distributions }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, samples, error: error instanceof Error ? error.message : String(error) }));
  throw error;
} finally {
  if (server) await stopQaServer(server.child);
  if (qaUserId) {
    const senses = await dbList(env, 'TEABLE_WORD_SENSES_TABLE_ID');
    for (const sense of senses.filter((row) => row.fields?.user_id === qaUserId)) {
      await dbDelete(env, 'TEABLE_WORD_SENSES_TABLE_ID', sense.id);
    }
  }
  if (runId) recoverFixture(runId, envPath);
}
