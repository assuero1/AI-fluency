import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../supabase/migrations/0013_flashcard_completion_claim.sql', import.meta.url), 'utf8');
const pgTap = readFileSync(new URL('../../supabase/tests/0013_flashcard_completion_security.sql', import.meta.url), 'utf8');
const concurrencyPgTap = readFileSync(new URL('../../supabase/tests/0013_flashcard_completion_concurrency.sql', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../../packages/contracts/src/flashcard-rules.ts', import.meta.url), 'utf8');
const newWordsService = readFileSync(new URL('../../lib/learning/new-words.ts', import.meta.url), 'utf8');

describe('durable flashcard completion SQL', () => {
  it('keeps a private tenant-owned pending/completed ledger', () => {
    expect(sql).toContain('flashcard_completion_effects');
    expect(sql).toContain("state in ('effects_pending', 'effects_completed')");
    expect(sql).toContain('foreign key (session_id, user_id, language_profile_id)');
    expect(sql).toContain('revoke all on table public.flashcard_completion_effects from public, anon, authenticated');
    expect(sql).not.toMatch(/create policy flashcard_completion_effects_/i);
  });

  it('claims and finalizes with authenticated tenant/type checks and fixed lock order', () => {
    expect(sql).toContain('complete_flashcard_practice_durable');
    expect(sql).not.toMatch(/p_result(?:\s|,|\))|p_effects_plan|p_score|p_correct_count|p_presentation_count/);
    expect(sql).toContain('public.flashcard_attempts');
    expect(sql).toContain('public.flashcards');
    expect(sql).toContain('queue_incomplete');
    expect(sql).toContain("and ps.type = 'flashcards'");
    expect(sql).toContain('v_user_id uuid := public.current_user_id()');
    expect(sql).toContain('for update of ps');
    expect(sql).toMatch(/from public\.flashcard_completion_effects[\s\S]*for update/);
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = pg_catalog, public');
    expect(sql).not.toContain('p_user_id');
  });

  it('applies review, achievement, quest, XP, event and completed marker in one transaction', () => {
    expect(sql).toContain('review_applied');
    expect(sql).not.toMatch(/translation\s*=\s*case when v_fields/);
    expect(sql).not.toMatch(/part_of_speech\s*=\s*case when v_fields/);
    expect(sql).toContain("v_day := (v_now at time zone");
    expect(sql).toContain('update public.words');
    expect(sql).toContain('update public.word_senses');
    expect(sql).toContain('insert into public.engagement_achievements');
    expect(sql).toContain('update public.users');
    expect(sql).toContain("'flashcard_practice_completed'");
    expect(sql).toContain("state = 'effects_completed'");
    expect(sql).toContain("status = 'completed'");
  });

  it('serializes every session mutation and prevents duplicate active/preparing sessions', () => {
    expect(sql).toContain('flashcard_session_operations');
    expect(sql).toContain('claim_flashcard_session_operation');
    expect(sql).toContain('release_flashcard_session_operation');
    expect(sql).toMatch(/create unique index[\s\S]*practice_sessions[\s\S]*status in \('preparing', 'active'\)/i);
  });

  it('makes attempts private and validates deterministic global queue history in the RPC', () => {
    expect(sql).toContain('revoke insert, update, delete on table public.flashcard_attempts from authenticated');
    expect(sql).toContain('record_flashcard_attempt');
    expect(sql).toContain('flashcard_expected_next');
    expect(sql).toContain("v_attempt.final_rating in ('forgot','hard')");
    expect(sql).toContain("v_attempt.final_rating = 'forgot' then 3 else 5");
    expect(sql).toContain('queue_conflict');
    expect(sql).toContain('undo_flashcard_attempt_durable');
    expect(sql).toMatch(/dueAfterIndex[^]*?then \(value->>'seq'\)::integer else \(value->>'presentationNumber'\)::integer end/);
  });

  it('uses the shared Unicode and daily snapshot boundaries', () => {
    expect(sql).toContain('normalize(coalesce(p_value');
    expect(sql).toContain("normalize(coalesce(p_value,''), NFD)");
    expect(sql).not.toMatch(/translate\(v_normalized,'áàâãä/);
    expect(sql).toMatch(/from public\.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id/);
    expect(sql).toMatch(/from public\.practice_sessions\s+where user_id=v_user_id and language_profile_id=p_language_profile_id and status='completed' and type<>'new_words'/);
    expect(sql).toMatch(/from public\.words where user_id=v_user_id and review_state is not null/);
  });

  it('makes Task 8 retries explicit at the RPC boundary', () => {
    expect(sql).toContain("v_status:='existing'");
    expect(sql).toContain("jsonb_build_object('status',v_status");
    expect(sql).toContain("'fields',to_jsonb(v_attempt)-'id'");
    expect(sql).toMatch(/record_new_words_attempt_durable[\s\S]*perform public\.flashcard_apply_attempt_review\(v_attempt\.id\)[\s\S]*'new_words_attempt_judged'/);
    expect(sql).toContain("'new_words_attempt:'||v_attempt.id::text");
    expect(sql).toContain('on conflict(legacy_id) do nothing');
    expect(sql).toContain('flashcard_test_fault_new_words_after_insert');
    expect(sql).toContain('flashcard_test_fault_new_words_after_review');
    expect(sql).not.toContain('grant execute on function public.mark_new_words_attempt_reviewed');
    expect(newWordsService).not.toContain('applySenseReview(client');
    expect(newWordsService).not.toContain('client.createEvent(user.id, "new_words_attempt_judged"');
    expect(newWordsService).toContain('return storedAttemptResult(persisted, sentences, userTranslation, snapshot.nativeLanguageCode)');
    expect(pgTap).toContain('decomposed Unicode answer matches the NFC expected answer');
    expect(pgTap).toContain('other-profile activity does not complete current-profile quests');
    expect(pgTap).toContain('null review_state does not count as a saved word');
    expect(pgTap).toContain('A3 wins the eligible dueAfterIndex tie before E2');
    expect(pgTap).toContain('Task 8 insert fault rolls back the attempt');
    expect(pgTap).toContain('Task 8 crash after review rolls back SRS');
    expect(pgTap).toContain('Task 8 recovery emits one event');
    expect(pgTap).toContain('existing response returns the persisted winning judgment');
  });

  it('mirrors the shared full adaptive rules and complete effect catalogs', () => {
    expect(rules).toContain("FLASHCARD_RULESET_VERSION = 'flashcards-v3'");
    expect(sql).toContain('Shared declarative ruleset: flashcards-v3');
    for (const key of ['finish_conversation','finish_training','sharp_training','learn_words','practice_minutes','clear_queue']) {
      expect(sql).toContain(`'${key}'`);
      expect(rules).toContain(key);
    }
    for (const key of ['first_conversation','conversations_10','conversations_50','words_25','words_200','consolidated_50','streak_3','streak_7','streak_30','training_score_90','new_words_25','senses_5','simulation_first','focus_practice','comeback']) {
      expect(sql).toContain(`'${key}'`);
    }
    expect(sql).toContain('flashcard_adaptive_review');
    expect(sql).toContain("'review_version', 'srs-v2'");
    expect(sql).toContain("jsonb_array_elements_text(coalesce(c.supporting_word_ids");
    expect(sql).toContain("not (c.card_type='listening' and coalesce(a.audio_failed,false))");
  });

  it('ships a transactional two-tenant adversarial pgTAP contract', () => {
    expect(pgTap).toContain('begin;');
    expect(pgTap).toContain('rollback;');
    expect(pgTap).toContain('task9-attacker@example.invalid');
    expect(pgTap).toContain('attacker cannot poison the ledger');
    expect(pgTap).toContain('retry returns immutable winning result');
    expect(pgTap).toContain('owner finalizes atomically');
    expect(pgTap).toContain('incomplete session cannot complete');
    expect(pgTap).toContain('outside practiced set stays unchanged');
    expect(pgTap).toContain('forged completion parameters are not accepted');
    expect(pgTap).toContain('attempt and completion serialize');
    expect(pgTap).toContain('undo and completion serialize');
    expect(pgTap).toContain('two retrains across instances create at most one live session');
    expect(pgTap).toContain('retry does not duplicate XP');
    expect(pgTap).toContain('after_reviews rolls back adaptive review fields');
    expect(pgTap).toContain('fault rolls back achievements');
    expect(pgTap).toContain('audio-failed listening target is excluded from review');
    expect(pgTap).toContain('the full catalog can unlock multiple achievements atomically');
    expect(concurrencyPgTap).toContain("dblink_send_query('task9_a'");
    expect(concurrencyPgTap).toContain('completion waits for and includes the concurrent valid attempt');
    expect(concurrencyPgTap).toContain('Task 8 concurrent retry returns the completed existing result');
    expect(concurrencyPgTap).toContain('Task 8 concurrent callers apply one review');
    expect(concurrencyPgTap).toContain('Task 8 concurrent callers emit one event');
    expect(concurrencyPgTap).toContain('completion waits for undo and sees the restored queue');
    expect(concurrencyPgTap).toContain('two connections create at most one active flashcard session');
  });
});
