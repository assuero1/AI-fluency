begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-d000-000000000001', 'task10-owner@example.invalid', 'x', now(), '{}'::jsonb, now(), now()),
  ('00000000-0000-4000-d000-000000000002', 'task10-attacker@example.invalid', 'x', now(), '{}'::jsonb, now(), now());

insert into public.language_profiles (id, user_id, language_code, language_name, level, created_at)
values
  ('10000000-0000-4000-d000-000000000001', (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'), 'en', 'English', 'Intermediário (B1)', now()),
  ('10000000-0000-4000-d000-000000000002', (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'), 'es', 'Spanish', 'Intermediário (B1)', now());

update public.users
set current_streak=7, timezone='America/Sao_Paulo'
where auth_user_id='00000000-0000-4000-d000-000000000001';

select ok(has_function_privilege('authenticated','public.ack_streak_milestone(uuid,integer)','execute'),'authenticated may acknowledge a streak milestone');
select ok(not has_function_privilege('anon','public.ack_streak_milestone(uuid,integer)','execute'),'anon cannot acknowledge a streak milestone');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000002',true);
select throws_ok(
  $$select public.ack_streak_milestone('10000000-0000-4000-d000-000000000001',7)$$,
  'P0002','profile not found','another tenant cannot acknowledge the owner profile'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000001',true);
select is((public.ack_streak_milestone('10000000-0000-4000-d000-000000000001',7)->>'status'),'acknowledged','owner acknowledges the eligible milestone');
select is((public.ack_streak_milestone('10000000-0000-4000-d000-000000000001',7)->>'status'),'already_acknowledged','same user/profile/day/milestone is idempotent');
select is((select count(*)::integer from public.app_events where event_name='streak_milestone_acknowledged' and payload->>'language_profile_id'='10000000-0000-4000-d000-000000000001'),1,'idempotent retry persists one event');
select throws_ok(
  $$select public.ack_streak_milestone('10000000-0000-4000-d000-000000000001',14)$$,
  '22023','invalid milestone','milestone above the current streak is rejected'
);
select is((public.ack_streak_milestone('10000000-0000-4000-d000-000000000002',7)->>'status'),'acknowledged','a second owned language profile has an independent acknowledgment');

select * from finish();
rollback;
