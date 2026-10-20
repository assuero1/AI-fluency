// Real persistence/API audit using a newly allocated, disposable Auth identity.
// Never uses QA_USER_EMAIL from the established environment or scans users.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { assertQaEnvironment, readEnv, required } from './qa-env.mjs';
import { getSupabaseAdmin } from './lib/supabase-admin.mjs';
import { qaAuthCookieHeader, startQaServer, stopQaServer } from './qa-test-runtime.mjs';

const envArg = process.argv.indexOf('--env');
const sourceEnv = readEnv(envArg < 0 ? '.env.qa.local' : process.argv[envArg + 1]);
assertQaEnvironment(sourceEnv);
for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) required(sourceEnv, key);
const refArg = process.argv.indexOf('--expected-project-ref');
const expectedRef = refArg < 0 ? undefined : process.argv[refArg + 1];
const actualRef = new URL(sourceEnv.SUPABASE_URL).hostname.split('.')[0];
if (!expectedRef || expectedRef !== actualRef) throw new Error('Explicit expected Supabase project ref is required and must match the QA environment.');
const runId = `audit-${randomUUID()}`;
const outputDir = 'docs/verification/auditoria-integral/evidencias';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'talkito-audit-'));
const envPath = path.join(tmpDir, '.env.audit');
const admin = getSupabaseAdmin(sourceEnv);
const report = { runId, kind: 'real-database-and-api', checks: [], cleanup: 'pending' };
const created = [];
let authId;
let userId;
let server;
let failure;
const extraAuthIds = [];

function check(condition, message, detail) {
  report.checks.push({ message, passed: Boolean(condition), ...(detail ? { detail } : {}) });
  if (!condition) throw new Error(message);
}
async function insert(table, fields) {
  if (!authId || !userId) throw new Error('No exclusively allocated audit identity.');
  const { data, error } = await admin.from(table).insert({ ...fields, user_id: userId }).select('id').single();
  if (error) throw new Error(`Synthetic insert ${table}: ${error.message}`);
  created.push({ table, id: data.id });
  saveReport();
  return data.id;
}
function saveReport() {
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, `${runId}.json`), JSON.stringify({ ...report, authId, userId, extraAuthIds, created }, null, 2));
}

try {
  const env = { ...sourceEnv, QA_USER_EMAIL: `${runId}@example.com`, QA_USER_PASSWORD: randomBytes(32).toString('base64url') };
  const { data, error } = await admin.auth.admin.createUser({
    email: env.QA_USER_EMAIL, password: env.QA_USER_PASSWORD, email_confirm: true,
    user_metadata: { name: runId },
  });
  if (error || !data.user?.id) throw new Error(`Allocate audit identity: ${error?.message ?? 'no ID'}`);
  authId = data.user.id;
  saveReport();
  const me = await admin.from('users').select('id').eq('auth_user_id', authId).single();
  if (me.error || !me.data?.id) throw new Error('New Auth identity has no public users row.');
  userId = me.data.id;
  check(Boolean(authId && userId), 'Identity allocated exclusively for this run');
  fs.writeFileSync(envPath, Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n'), { mode: 0o600 });

  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
  const month = date.slice(0, 7);
  const profileId = await insert('language_profiles', { language_code: 'en', language_name: 'Inglês', level: 'Intermediário (B1)', correction_style: 'Corrigir sempre', created_at: now.toISOString() });
  const userUpdate = await admin.from('users').update({ active_language_id: profileId, native_language_code: 'pt-BR', timezone: 'America/Sao_Paulo' }).eq('id', userId).eq('auth_user_id', authId);
  if (userUpdate.error) throw new Error(`Set audit profile: ${userUpdate.error.message}`);
  const conversationId = await insert('conversations', { language_profile_id: profileId, status: 'completed', started_at: now.toISOString(), ended_at: now.toISOString(), duration_seconds: 120, native_language_code: 'pt-BR', summary: 'Synthetic audit conversation' });
  const wordId = await insert('words', { language_profile_id: profileId, lemma: 'book', display_text: 'book', translation: 'livro', review_state: 'review', total_uses: 2, canonical_key: `${userId}:${profileId}:book`, first_used_at: now.toISOString() });
  await insert('words', { language_profile_id: profileId, lemma: 'receive', display_text: 'receive', translation: 'receber', review_state: 'difficult', total_uses: 1, canonical_key: `${userId}:${profileId}:receive`, first_used_at: now.toISOString() });
  await insert('practice_sessions', { language_profile_id: profileId, type: 'flashcards', status: 'completed', started_at: now.toISOString(), ended_at: now.toISOString(), duration_seconds: 120, selected_word_count: 2, correct_count: 2, focus: JSON.stringify({ result: { recoveredCards: 1 } }) });
  await insert('daily_feedbacks', { language_profile_id: profileId, date, native_language_code: 'pt-BR', fluency_score: 7, correction_score: 8, new_words_count: 2, strengths: 'Dados sintéticos', created_at: now.toISOString() });
  const cookie = await qaAuthCookieHeader(env);
  const originArg = process.argv.indexOf('--origin');
  const remoteOrigin = originArg < 0 ? null : process.argv[originArg + 1];
  if (remoteOrigin && remoteOrigin !== 'https://talkito-mu.vercel.app') throw new Error('Only the established production origin is allowed for remote retests.');
  server = remoteOrigin ? { baseUrl: remoteOrigin } : await startQaServer(3018, envPath, { headers: { cookie }, logPath: path.join(tmpDir, 'server.log') });
  report.origin = server.baseUrl;
  const api = (pathname, init = {}) => fetch(`${server.baseUrl}${pathname}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  const progressResponse = await api('/api/progress');
  const body = await progressResponse.json();
  check(progressResponse.ok, 'Authenticated progress API responds');
  const expected = { correctionScore: 8, flashcardWords: 2, flashcardMinutes: 2, consolidatedWords: 1, difficultWords: 1, recoveredWords: 1, completedConversations: 1, newWordsMonth: 2 };
  for (const [metric, value] of Object.entries(expected)) check(body.progress?.metrics?.[metric] === value, `progress.${metric} = ${value}`, { observed: body.progress?.metrics?.[metric] });
  check(body.progress?.profile?.monthlyConversations === 1, 'Monthly conversations reconcile with the synthetic ledger');
  const wordsResponse = await api('/api/words');
  const words = await wordsResponse.json();
  check(wordsResponse.ok && words.words?.some(word => word.id === wordId && word.displayText === 'book'), 'Saved vocabulary is read back through the API');
  const stored = await admin.from('words').select('lemma,total_uses,translation').eq('id', wordId).eq('user_id', userId).single();
  check(!stored.error && stored.data?.lemma === 'book' && stored.data?.total_uses === 2 && stored.data?.translation === 'livro', 'Word storage remains consistent after API reads');
  const calendarResponse = await api(`/api/calendar?month=${month}`);
  const calendar = await calendarResponse.json();
  check(calendarResponse.ok, 'Authenticated calendar API responds');
  check(calendar.calendar?.totalPracticeSeconds === 240, 'Calendar month sums conversation and flashcard seconds', { observed: calendar.calendar?.totalPracticeSeconds });
  check(calendar.calendar?.weekPracticeSeconds === 240, 'Calendar trailing week includes flashcards', { observed: calendar.calendar?.weekPracticeSeconds });
  const calendarDay = await api(`/api/daily-feedback/${date}`);
  const dayData = await calendarDay.json();
  const trainingDay = dayData;
  check(calendarDay.ok && trainingDay.completedPracticeSessions?.some(session => session.type === 'flashcards' && session.durationSeconds === 120), 'Calendar day exposes completed training sessions');
  const completedMessage = await api(`/api/conversations/${conversationId}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Synthetic audit message.', clientRequestId: runId }) });
  check(completedMessage.status === 409, 'Completed conversation rejects additional messages');
  const foreignId = randomUUID();
  const inaccessible = await api(`/api/words/${foreignId}`);
  check(inaccessible.status === 404, 'Unknown vocabulary ID is not exposed');
  if (process.argv.includes('--browser')) {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 393, height: 851 }, locale: 'pt-BR', serviceWorkers: 'block' });
      await context.addCookies(cookie.split('; ').map(part => {
        const separator = part.indexOf('=');
        return { name: part.slice(0, separator), value: decodeURIComponent(part.slice(separator + 1)), url: server.baseUrl };
      }));
      const page = await context.newPage();
      await page.goto(`${server.baseUrl}/progresso`);
      await page.locator('.metric-number').first().waitFor();
      const displayed = await page.locator('.metric-grid .metric-number').allTextContents();
      check(JSON.stringify(displayed) === JSON.stringify(['8/10', '2', '1']), 'Web progress metrics match the database ledger', { observed: displayed });
      check((await page.locator('.metric-label').first().textContent())?.trim() === 'Nota de correção', 'Correction score is labelled as a score, not a count');
      await page.screenshot({ path: path.join(outputDir, `${runId}-progress.png`), fullPage: true });
      await page.reload();
      await page.locator('.metric-number').first().waitFor();
      check(JSON.stringify(await page.locator('.metric-grid .metric-number').allTextContents()) === JSON.stringify(['8/10', '2', '1']), 'Progress metrics survive page reload');
      await page.goto(`${server.baseUrl}/calendario?month=${month}`);
      const duration = page.locator('.calendar-feedback-card .title');
      await duration.waitFor();
      check((await duration.textContent())?.trim() === '4 min', 'Calendar presents 240 seconds as four minutes');
      await page.screenshot({ path: path.join(outputDir, `${runId}-calendar.png`), fullPage: true });
      await page.goto(`${server.baseUrl}/calendario/${date}`);
      await page.getByText('Treinos do dia', { exact: true }).waitFor();
      check(await page.getByText('Treinos do dia', { exact: true }).isVisible(), 'Calendar day renders training details in the browser');
    } finally {
      await browser.close();
    }
  }
  const learner = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const signedIn = await learner.auth.signInWithPassword({ email: env.QA_USER_EMAIL, password: env.QA_USER_PASSWORD });
  if (signedIn.error) throw new Error('Synthetic learner sign-in failed');
  const senseId = await insert('word_senses', { word_id: wordId, translation: 'livro', total_uses: 0, is_primary: true });
  const usageArgs = { p_word_id: wordId, p_conversation_id: conversationId, p_forms: ['book'], p_observed: 1, p_correct: 1, p_corrections: 0, p_used_at: now.toISOString() };
  const usage = await learner.rpc('record_vocabulary_usage_durable', usageArgs);
  check(!usage.error, 'Authenticated vocabulary usage transaction commits');
  const repeated = await Promise.all(Array.from({ length: 3 }, () => learner.rpc('record_vocabulary_usage_durable', { ...usageArgs, p_sense_id: senseId, p_sense_uses: 1 })));
  check(repeated.every(result => !result.error), 'Concurrent vocabulary retries complete');
  const persistedWord = await admin.from('words').select('total_uses').eq('id', wordId).eq('user_id', userId).single();
  const persistedSense = await admin.from('word_senses').select('total_uses').eq('id', senseId).eq('user_id', userId).single();
  check(persistedWord.data?.total_uses === 3 && persistedSense.data?.total_uses === 1, 'Word and sense credits remain unique after concurrent retries', { word: persistedWord.data?.total_uses, sense: persistedSense.data?.total_uses });
  const adoption = await admin.from('words').update({ vocabulary_adopted_from_conversation_id: conversationId }).eq('id', wordId).eq('user_id', userId);
  if (adoption.error) throw new Error('Synthetic adoption setup failed');
  const adoptions = await Promise.all(Array.from({ length: 3 }, () => learner.rpc('apply_vocabulary_adoptions_to_feedback', { p_conversation_id: conversationId })));
  const feedbackAfterAdoption = await admin.from('daily_feedbacks').select('new_words_count').eq('user_id', userId).eq('language_profile_id', profileId).single();
  check(adoptions.every(result => !result.error) && feedbackAfterAdoption.data?.new_words_count === 3, 'Concurrent adoption retries add one new word to daily feedback');
  const adoptionRetry = await learner.rpc('apply_vocabulary_adoptions_to_feedback', { p_conversation_id: conversationId });
  check(!adoptionRetry.error && adoptionRetry.data === 0, 'Repeated adoption response does not apply feedback twice');
  const historicalXp = await learner.rpc('award_conversation_xp_once', { p_conversation_id: conversationId });
  check(!historicalXp.error && historicalXp.data === 0, 'Historical completed conversation is not awarded again');
  const beforeXp = await admin.from('users').select('xp_total').eq('id', userId).eq('auth_user_id', authId).single();
  const pending = await admin.from('conversations').update({ completion_effects_pending: true }).eq('id', conversationId).eq('user_id', userId);
  if (pending.error) throw new Error('Synthetic XP opt-in failed');
  const awards = await Promise.all(Array.from({ length: 3 }, () => learner.rpc('award_conversation_xp_once', { p_conversation_id: conversationId })));
  const afterXp = await admin.from('users').select('xp_total').eq('id', userId).eq('auth_user_id', authId).single();
  check(awards.every(result => !result.error) && afterXp.data?.xp_total === Number(beforeXp.data?.xp_total ?? 0) + 25, 'Concurrent completion retries award exactly 25 XP');
  const otherEmail = `${runId}-other@example.com`;
  const otherPassword = randomBytes(32).toString('base64url');
  const other = await admin.auth.admin.createUser({ email: otherEmail, password: otherPassword, email_confirm: true });
  if (other.error || !other.data.user?.id) throw new Error('Allocate second synthetic identity failed');
  extraAuthIds.push(other.data.user.id);
  saveReport();
  const stranger = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  if ((await stranger.auth.signInWithPassword({ email: otherEmail, password: otherPassword })).error) throw new Error('Second synthetic sign-in failed');
  check(Boolean((await stranger.rpc('record_vocabulary_usage_durable', usageArgs)).error), 'Second synthetic user cannot credit the first user vocabulary');
  check(Boolean((await stranger.rpc('award_conversation_xp_once', { p_conversation_id: conversationId })).error), 'Second synthetic user cannot award the first user XP');
  check(Boolean((await stranger.rpc('apply_vocabulary_adoptions_to_feedback', { p_conversation_id: conversationId })).error), 'Second synthetic user cannot apply the first user adoptions');
  await stranger.auth.signOut({ scope: 'local' });
  await learner.auth.signOut({ scope: 'local' });
  report.passed = true;
} catch (error) {
  failure = error;
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  if (server?.child) await stopQaServer(server.child);
  const cleanupErrors = [];
  // Each ID below was allocated by this process, never discovered by scanning.
  for (const record of [...created].reverse()) {
    const result = await admin.from(record.table).delete().eq('id', record.id).eq('user_id', userId);
    if (result.error) cleanupErrors.push(`${record.table}: ${result.error.message}`);
    const remaining = await admin.from(record.table).select('id').eq('id', record.id);
    if (remaining.error || remaining.data?.length) cleanupErrors.push(`${record.table}: residual synthetic ID`);
  }
  // Progress/calendars may create milestone events for this identity only.
  if (userId) {
    const events = await admin.from('app_events').delete().eq('user_id', userId);
    if (events.error) cleanupErrors.push(`app_events: ${events.error.message}`);
    const leftovers = await admin.from('app_events').select('id').eq('user_id', userId);
    if (leftovers.error || leftovers.data?.length) cleanupErrors.push('app_events: residual audit events');
    // Reads only this newly allocated identity, including any auxiliary rows
    // created by read-side backfills; no admin scan of a shared table.
    for (const table of ['word_senses', 'word_occurrences', 'word_usage_summaries', 'messages', 'corrections', 'flashcards', 'flashcard_attempts']) {
      const removed = await admin.from(table).delete().eq('user_id', userId);
      if (removed.error) cleanupErrors.push(`${table}: ${removed.error.message}`);
      const remaining = await admin.from(table).select('id').eq('user_id', userId);
      if (remaining.error || remaining.data?.length) cleanupErrors.push(`${table}: residual audit rows`);
    }
  }
  if (authId && !cleanupErrors.length) {
    const result = await admin.auth.admin.deleteUser(authId);
    if (result.error) cleanupErrors.push(`Auth cleanup: ${result.error.message}`);
    const publicUser = await admin.from('users').select('id').eq('auth_user_id', authId);
    if (publicUser.error || publicUser.data?.length) cleanupErrors.push('Residual public audit user');
  }
  for (const id of extraAuthIds) {
    const removed = await admin.auth.admin.deleteUser(id);
    if (removed.error) cleanupErrors.push('Secondary Auth cleanup failed');
    const remaining = await admin.from('users').select('id').eq('auth_user_id', id);
    if (remaining.error || remaining.data?.length) cleanupErrors.push('Secondary public audit user remains');
  }
  report.cleanup = cleanupErrors.length ? 'failed' : 'passed';
  report.cleanupErrors = cleanupErrors;
  saveReport();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(JSON.stringify({ runId, passed: report.passed, checks: report.checks.length, cleanup: report.cleanup, error: report.error }));
  if (cleanupErrors.length) throw new Error(`Audit cleanup failed; see ${runId}.json`);
}
if (failure) throw new Error(report.error);
