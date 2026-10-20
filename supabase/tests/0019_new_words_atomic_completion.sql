begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-d000-000000000019','task19-completion@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d000-000000000019',
  (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000019'),
  'en','English','Intermediário (B1)',now());
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,selected_word_count,created_at,updated_at)
values('20000000-0000-4000-d000-000000000019',
  (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000019'),
  '10000000-0000-4000-d000-000000000019','new_words','{}','active',now(),0,now(),now());

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000019',true);
select is((public.complete_new_words_practice_durable(
  '20000000-0000-4000-d000-000000000019','10000000-0000-4000-d000-000000000019',
  'task19-completion-1','{"score":100}'::jsonb,now(),60,0,0,100,0,
  '{"baseXp":{"amount":0,"reason":"new_words"},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-09-23","timeZone":"UTC","wordCount":0},"completionEvent":{}}'::jsonb
)->>'status'),'effects_completed','new completion applies claim and effects in one call');
select is((public.complete_new_words_practice_durable(
  '20000000-0000-4000-d000-000000000019','10000000-0000-4000-d000-000000000019',
  'task19-completion-1','{"score":100}'::jsonb,now(),60,0,0,100,0,
  '{"baseXp":{"amount":0,"reason":"new_words"},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-09-23","timeZone":"UTC","wordCount":0},"completionEvent":{}}'::jsonb
)->>'status'),'effects_completed','retry returns completed immutable result');
select is((public.complete_new_words_practice_durable(
  '20000000-0000-4000-d000-000000000019','10000000-0000-4000-d000-000000000019',
  'task19-completion-2','{"score":100}'::jsonb,now(),60,0,0,100,0,
  '{"baseXp":{"amount":0,"reason":"new_words"},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-09-23","timeZone":"UTC","wordCount":0},"completionEvent":{}}'::jsonb
)->>'status'),'conflict','different completion id cannot replay effects');
reset role;
select is((select count(*)::integer from public.new_words_completion_effects
  where session_id='20000000-0000-4000-d000-000000000019'),1,'one durable ledger row exists');
select is((select status from public.practice_sessions
  where id='20000000-0000-4000-d000-000000000019'),'completed','session is completed durably');

select * from finish();
rollback;
