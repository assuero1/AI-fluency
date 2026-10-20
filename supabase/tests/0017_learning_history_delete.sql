-- Apply migrations through 0017 in an isolated database, then run this
-- transactional pgTAP contract. All fixtures roll back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

insert into auth.users (id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values
  ('00000000-0000-4000-d000-000000000001','task17-owner@example.invalid','x',now(),'{}',now(),now()),
  ('00000000-0000-4000-d000-000000000002','task17-other@example.invalid','x',now(),'{}',now(),now());

insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values
  ('10000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'en','English','Intermediário (B1)',now()),
  ('10000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'es','Spanish','Intermediário (B1)',now()),
  ('10000000-0000-4000-d000-000000000003',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000002'),'en','English','Intermediário (B1)',now());

insert into public.words(id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,review_state)
values
  ('30000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'10000000-0000-4000-d000-000000000001','delete-me','task17-delete-me','Delete me','Apague-me','new'),
  ('30000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'10000000-0000-4000-d000-000000000002','keep-me','task17-keep-me','Keep me','Mantenha-me','new');

insert into public.word_senses(id,user_id,word_id,sense_key,translation,is_primary,sense_order,review_state)
values
  ('31000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'30000000-0000-4000-d000-000000000001','task17-delete-sense','Apague-me',true,1,'new'),
  ('31000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'30000000-0000-4000-d000-000000000002','task17-keep-sense','Mantenha-me',true,1,'new');

insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values
  ('20000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'10000000-0000-4000-d000-000000000001','flashcards','{}','active',now(),now(),now()),
  ('20000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'10000000-0000-4000-d000-000000000002','flashcards','{}','active',now(),now(),now());

insert into public.flashcards(id,user_id,practice_session_id,target_word_id,target_sense_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values
  ('40000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'20000000-0000-4000-d000-000000000001','30000000-0000-4000-d000-000000000001','31000000-0000-4000-d000-000000000001','[]','target_to_native','Delete me','Apague-me','[]',0,now()),
  ('40000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'20000000-0000-4000-d000-000000000002','30000000-0000-4000-d000-000000000002','31000000-0000-4000-d000-000000000002','[]','target_to_native','Keep me','Mantenha-me','[]',0,now());

insert into public.flashcard_attempts(id,user_id,practice_session_id,flashcard_id,word_id,sense_id,presentation_number,client_attempt_id,final_rating,created_at)
values
  ('50000000-0000-4000-d000-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'20000000-0000-4000-d000-000000000001','40000000-0000-4000-d000-000000000001','30000000-0000-4000-d000-000000000001','31000000-0000-4000-d000-000000000001',1,'task17-delete-attempt','good',now()),
  ('50000000-0000-4000-d000-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),'20000000-0000-4000-d000-000000000002','40000000-0000-4000-d000-000000000002','30000000-0000-4000-d000-000000000002','31000000-0000-4000-d000-000000000002',1,'task17-keep-attempt','good',now());

insert into public.app_events(user_id,event_name,payload,created_at)
values(
  (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),
  'learning_history_delete_challenge',
  jsonb_build_object('token','task17-valid-token','scope','learning_history','language_profile_id','10000000-0000-4000-d000-000000000001','expiresAt',(extract(epoch from clock_timestamp())*1000+600000)::bigint),
  now()
);

select ok(has_function_privilege('authenticated','public.delete_learning_history_durable(uuid,text,text)','execute'),'authenticated may call the deletion boundary');
select ok(not has_function_privilege('anon','public.delete_learning_history_durable(uuid,text,text)','execute'),'anon cannot call the deletion boundary');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000002',true);
select throws_ok(
  $$select public.delete_learning_history_durable('10000000-0000-4000-d000-000000000001','task17-valid-token','LIMPAR HISTORICO')$$,
  'P0002','profile not found','another user cannot delete the owner history'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000001',true);
select throws_ok(
  $$select public.delete_learning_history_durable('10000000-0000-4000-d000-000000000001','task17-valid-token','WRONG')$$,
  '22023','invalid confirmation phrase','the exact confirmation phrase is required'
);
select throws_ok(
  $$select public.delete_learning_history_durable('10000000-0000-4000-d000-000000000001','wrong-token','LIMPAR HISTORICO')$$,
  '22023','confirmation expired or invalid','the unexpired challenge token is required'
);
create temp table task17_result(payload jsonb);
insert into task17_result values(public.delete_learning_history_durable(
  '10000000-0000-4000-d000-000000000001','task17-valid-token','LIMPAR HISTORICO'
));
reset role;

select is((select (payload#>>'{deleted,flashcardAttempts}')::integer from task17_result),1,'the RPC reports the deleted private attempt');
select is((select count(*)::integer from public.flashcard_attempts where id='50000000-0000-4000-d000-000000000001'),0,'target-profile attempts are deleted');
select is((select count(*)::integer from public.flashcards where id='40000000-0000-4000-d000-000000000001'),0,'target-profile flashcards are deleted');
select is((select count(*)::integer from public.word_senses where id='31000000-0000-4000-d000-000000000001'),0,'target-profile senses are deleted');
select is((select count(*)::integer from public.words where id='30000000-0000-4000-d000-000000000001'),0,'target-profile words are deleted');
select is((select count(*)::integer from public.practice_sessions where id='20000000-0000-4000-d000-000000000001'),0,'target-profile sessions are deleted');
select is((select count(*)::integer from public.flashcard_attempts where id='50000000-0000-4000-d000-000000000002'),1,'another language attempts are preserved');
select is((select count(*)::integer from public.words where id='30000000-0000-4000-d000-000000000002'),1,'another language words are preserved');
select is((select count(*)::integer from public.users where auth_user_id='00000000-0000-4000-d000-000000000001'),1,'the account is preserved');
select is((select count(*)::integer from public.language_profiles where user_id=(select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000001')),2,'all language profiles are preserved');
select is((select count(*)::integer from public.app_events where event_name='learning_history_delete_challenge' and payload->>'token'='task17-valid-token'),0,'the challenge is consumed');
select is((select count(*)::integer from public.app_events where event_name='learning_history_deleted' and payload->>'language_profile_id'='10000000-0000-4000-d000-000000000001'),1,'one deletion audit event is recorded');

select * from finish();
rollback;
