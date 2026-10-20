-- Two real PostgreSQL connections exercise the row-lock order used by attempt,
-- undo and completion. Fixtures are committed so both dblink sessions see them;
-- every identifier is reserved for this test and removed at the end.
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set search_path=public,extensions;
select no_plan();

delete from public.engagement_achievements where user_id='00000000-0000-4000-a000-000000000013';
delete from public.app_events where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcard_test_faults where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcard_attempts where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcards where user_id='00000000-0000-4000-a000-000000000013';
delete from public.practice_sessions where user_id='00000000-0000-4000-a000-000000000013';
delete from public.words where user_id='00000000-0000-4000-a000-000000000013';
delete from public.language_profiles where user_id='00000000-0000-4000-a000-000000000013';
delete from public.users where id='00000000-0000-4000-a000-000000000013';
delete from auth.users where id='00000000-0000-4000-c000-000000000013';
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-c000-000000000013','task9-concurrency@example.invalid','x',now(),'{}',now(),now());
update public.users set id='00000000-0000-4000-a000-000000000013',timezone='UTC' where auth_user_id='00000000-0000-4000-c000-000000000013';
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-c000-000000000013','00000000-0000-4000-a000-000000000013','en','English','Intermediário (B1)',now());
insert into public.words(id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,review_state,review_due_at)
values('30000000-0000-4000-c000-000000000013','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','lock','task9-concurrency-lock','lock','trava','learning',now());

select dblink_connect('task9_a','dbname='||current_database());
select dblink_connect('task9_b','dbname='||current_database());
select dblink_exec('task9_a','set role authenticated');
select dblink_exec('task9_b','set role authenticated');
select * from dblink('task9_a',$$select set_config('request.jwt.claim.sub','00000000-0000-4000-c000-000000000013',false),set_config('app.flashcard_test_mode','on',false)$$) as t(jwt text,test_mode text);
select * from dblink('task9_b',$$select set_config('request.jwt.claim.sub','00000000-0000-4000-c000-000000000013',false),set_config('app.flashcard_test_mode','on',false)$$) as t(jwt text,test_mode text);

insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-c000-000000000017','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','new_words','{}','active',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values('40000000-0000-4000-c000-000000000017','00000000-0000-4000-a000-000000000013','20000000-0000-4000-c000-000000000017','30000000-0000-4000-c000-000000000013','[]','target_to_native','lock','trava','[]',0,now());
select is(dblink_exec('task9_a','begin'),'BEGIN','Task 8 first caller opens a transaction');
select * from dblink('task9_a',$$select id::text from public.practice_sessions where id='20000000-0000-4000-c000-000000000017' for update$$) as t(id text);
select ok(dblink_send_query('task9_b',$$select public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-c000-000000000017","flashcard_id":"40000000-0000-4000-c000-000000000017","client_attempt_id":"task8-concurrent-retry","user_answer":"trava","normalized_answer":"trava","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"judgment_json":{"verdict":"correct"}}')::text$$),'Task 8 concurrent retry waits on the session row');
select is((select (value::jsonb)->>'status' from dblink('task9_a',$$select public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-c000-000000000017","flashcard_id":"40000000-0000-4000-c000-000000000017","client_attempt_id":"task8-concurrent-retry","user_answer":"trava","normalized_answer":"trava","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"judgment_json":{"verdict":"correct"}}')::text$$) as t(value text)),'recorded','Task 8 first caller completes attempt and effects atomically');
select is(dblink_exec('task9_a','commit'),'COMMIT','Task 8 first caller commits before retry returns');
select is((select (value::jsonb)->>'status' from dblink_get_result('task9_b') as t(value text)),'existing','Task 8 concurrent retry returns the completed existing result');
select is((select count(*)::integer from public.flashcard_attempts where client_attempt_id='task8-concurrent-retry' and review_applied),1,'Task 8 concurrent callers apply one review');
select is((select count(*)::integer from public.app_events where event_name='new_words_attempt_judged' and payload->>'client_attempt_id'='task8-concurrent-retry'),1,'Task 8 concurrent callers emit one event');

insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-c000-000000000013','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','flashcards','{}','active',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values('40000000-0000-4000-c000-000000000013','00000000-0000-4000-a000-000000000013','20000000-0000-4000-c000-000000000013','30000000-0000-4000-c000-000000000013','[]','target_to_native','lock','trava','[]',0,now());
insert into public.flashcard_test_faults(session_id,user_id,stage)
values('20000000-0000-4000-c000-000000000013','00000000-0000-4000-a000-000000000013','hold_attempt');

select ok(dblink_send_query('task9_a',$$select public.record_flashcard_attempt('20000000-0000-4000-c000-000000000013','10000000-0000-4000-c000-000000000013','task9-concurrent-attempt','40000000-0000-4000-c000-000000000013',1,'trava','good',null,null,false,false,1200,0,false,false)::text$$),'attempt starts on connection A');
select is((select status from dblink('task9_b',$$select public.complete_flashcard_practice_durable('20000000-0000-4000-c000-000000000013','10000000-0000-4000-c000-000000000013','task9-concurrent-complete')->>'status'$$) as t(status text)),'effects_completed','completion waits for and includes the concurrent valid attempt');
select is((select (value::jsonb)->>'status' from dblink_get_result('task9_a') as t(value text)),'recorded','attempt commits exactly once');

delete from public.flashcard_test_faults where session_id='20000000-0000-4000-c000-000000000013';
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-c000-000000000014','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','flashcards','{}','active',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values('40000000-0000-4000-c000-000000000014','00000000-0000-4000-a000-000000000013','20000000-0000-4000-c000-000000000014','30000000-0000-4000-c000-000000000013','[]','target_to_native','lock','trava','[]',0,now());
select * from dblink('task9_a',$$select public.record_flashcard_attempt('20000000-0000-4000-c000-000000000014','10000000-0000-4000-c000-000000000013','task9-undo-attempt-01','40000000-0000-4000-c000-000000000014',1,'trava','good',null,null,false,false,1200,0,false,false)::text$$) as t(value text);
insert into public.flashcard_test_faults(session_id,user_id,stage)
values('20000000-0000-4000-c000-000000000014','00000000-0000-4000-a000-000000000013','hold_undo');
select ok(dblink_send_query('task9_a',$$select public.undo_flashcard_attempt_durable('20000000-0000-4000-c000-000000000014','10000000-0000-4000-c000-000000000013','task9-concurrent-undo')::text$$),'undo starts on connection A');
select is((select status from dblink('task9_b',$$select public.complete_flashcard_practice_durable('20000000-0000-4000-c000-000000000014','10000000-0000-4000-c000-000000000013','task9-after-undo')->>'status'$$) as t(status text)),'queue_incomplete','completion waits for undo and sees the restored queue');
select is((select (value::jsonb)->>'status' from dblink_get_result('task9_a') as t(value text)),'undone','undo commits exactly once');

delete from public.flashcard_test_faults where session_id='20000000-0000-4000-c000-000000000014';
update public.practice_sessions set status='failed' where id='20000000-0000-4000-c000-000000000014';
select ok(dblink_send_query('task9_a',$$with inserted as (insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at) values('20000000-0000-4000-c000-000000000015','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','flashcards','{}','active',now(),now(),now()) on conflict do nothing returning 1) select count(*) from inserted$$),'first retrain starts on connection A');
select ok(dblink_send_query('task9_b',$$with inserted as (insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at) values('20000000-0000-4000-c000-000000000016','00000000-0000-4000-a000-000000000013','10000000-0000-4000-c000-000000000013','flashcards','{}','active',now(),now(),now()) on conflict do nothing returning 1) select count(*) from inserted$$),'second retrain starts on connection B');
create temp table task9_retrain_results(value bigint);
insert into task9_retrain_results select value from dblink_get_result('task9_a') as t(value bigint);
insert into task9_retrain_results select value from dblink_get_result('task9_b') as t(value bigint);
select is((select sum(value) from task9_retrain_results),1::numeric,'two connections create at most one active flashcard session');

select dblink_disconnect('task9_a');
select dblink_disconnect('task9_b');
delete from public.engagement_achievements where user_id='00000000-0000-4000-a000-000000000013';
delete from public.app_events where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcard_test_faults where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcard_attempts where user_id='00000000-0000-4000-a000-000000000013';
delete from public.flashcards where user_id='00000000-0000-4000-a000-000000000013';
delete from public.practice_sessions where user_id='00000000-0000-4000-a000-000000000013';
delete from public.words where user_id='00000000-0000-4000-a000-000000000013';
delete from public.language_profiles where user_id='00000000-0000-4000-a000-000000000013';
delete from public.users where id='00000000-0000-4000-a000-000000000013';
delete from auth.users where id='00000000-0000-4000-c000-000000000013';
select * from finish();
