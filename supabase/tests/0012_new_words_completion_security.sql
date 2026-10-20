-- Database contract for the Task 12 Supabase harness. This file is intentionally
-- transactional: it proves privileges and two-tenant RPC behavior, then rolls
-- every fixture back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-a000-000000000001', 'task8-owner@example.invalid', 'x', now(), '{}'::jsonb, now(), now()),
  ('00000000-0000-4000-a000-000000000002', 'task8-attacker@example.invalid', 'x', now(), '{}'::jsonb, now(), now());

insert into public.language_profiles (id, user_id, language_code, language_name, level, created_at)
values (
  '10000000-0000-4000-a000-000000000001',
  (select id from public.users where auth_user_id = '00000000-0000-4000-a000-000000000001'),
  'en', 'English', 'Intermediário (B1)', now()
);

insert into public.practice_sessions (
  id, user_id, language_profile_id, type, focus, status, started_at,
  selected_word_count, created_at, updated_at
) values (
  '20000000-0000-4000-a000-000000000001',
  (select id from public.users where auth_user_id = '00000000-0000-4000-a000-000000000001'),
  '10000000-0000-4000-a000-000000000001', 'new_words', '{}', 'active', now(), 0, now(), now()
);

select ok(not has_table_privilege('authenticated', 'public.new_words_completion_effects', 'select'), 'authenticated cannot select the private ledger');
select ok(not has_table_privilege('authenticated', 'public.new_words_completion_effects', 'insert'), 'authenticated cannot insert into the private ledger');
select ok(not has_table_privilege('authenticated', 'public.new_words_completion_effects', 'update'), 'authenticated cannot update the private ledger');
select ok(not has_table_privilege('authenticated', 'public.new_words_completion_effects', 'delete'), 'authenticated cannot delete from the private ledger');
select ok(has_function_privilege('authenticated', 'public.claim_new_words_completion(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb)', 'execute'), 'authenticated may call the claim RPC');
select ok(not has_function_privilege('anon', 'public.claim_new_words_completion(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb)', 'execute'), 'anon cannot call the claim RPC');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);

select throws_ok(
  $$insert into public.new_words_completion_effects
      (session_id, user_id, language_profile_id, completion_id, result, effect_plan)
    values (
      '20000000-0000-4000-a000-000000000001',
      public.current_user_id(),
      '10000000-0000-4000-a000-000000000001',
      'poisoned-completion', '{}'::jsonb, '{}'::jsonb
    )$$,
  '42501', 'permission denied for table new_words_completion_effects',
  'an attacker cannot poison another tenant session primary key'
);
select throws_ok(
  $$update public.new_words_completion_effects
       set state = 'effects_completed', result = '{"forged":true}'::jsonb, effect_plan = '{}'::jsonb$$,
  '42501', 'permission denied for table new_words_completion_effects',
  'an authenticated caller cannot forge ledger state, result, or effect plan'
);
select throws_ok(
  $$delete from public.new_words_completion_effects$$,
  '42501', 'permission denied for table new_words_completion_effects',
  'an authenticated caller cannot delete ledger recovery state'
);

select is(
  (public.claim_new_words_completion(
    '20000000-0000-4000-a000-000000000001',
    '10000000-0000-4000-a000-000000000001',
    'task8-owned-completion', '{"score":100}'::jsonb, now(), 60, 2, 2, 100, 0,
    '{"baseXp":{"amount":0,"reason":"new_words"},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-09-12","timeZone":"UTC","wordCount":0},"completionEvent":{}}'::jsonb
  )->>'status'),
  'not_found',
  'attacker claim cannot discover or lock the owner session'
);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
select is(
  (public.claim_new_words_completion(
    '20000000-0000-4000-a000-000000000001',
    '10000000-0000-4000-a000-000000000001',
    'task8-owned-completion', '{"score":100}'::jsonb, now(), 60, 2, 2, 100, 0,
    '{"baseXp":{"amount":0,"reason":"new_words"},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-09-12","timeZone":"UTC","wordCount":0},"completionEvent":{}}'::jsonb
  )->>'status'),
  'effects_pending',
  'owner can create a pending claim through the RPC'
);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
select is(
  (public.finalize_new_words_completion_effects(
    '20000000-0000-4000-a000-000000000001',
    '10000000-0000-4000-a000-000000000001',
    'task8-owned-completion'
  )->>'status'),
  'not_found',
  'attacker cannot finalize the owner ledger'
);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
select is(
  (public.finalize_new_words_completion_effects(
    '20000000-0000-4000-a000-000000000001',
    '10000000-0000-4000-a000-000000000001',
    'task8-owned-completion'
  )->>'status'),
  'effects_completed',
  'owner finalization completes required effects atomically'
);

select * from finish();
rollback;
