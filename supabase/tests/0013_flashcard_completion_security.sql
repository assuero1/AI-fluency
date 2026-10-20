begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-b000-000000000001', 'task9-owner@example.invalid', 'x', now(), '{}'::jsonb, now(), now()),
  ('00000000-0000-4000-b000-000000000002', 'task9-attacker@example.invalid', 'x', now(), '{}'::jsonb, now(), now());

-- Stable public user ids make quest hashing deterministic in this executable vector.
update public.users set id='00000000-0000-4000-a000-000000000001' where auth_user_id='00000000-0000-4000-b000-000000000001';
update public.users set id='00000000-0000-4000-a000-000000000002' where auth_user_id='00000000-0000-4000-b000-000000000002';

insert into public.language_profiles (id, user_id, language_code, language_name, level, created_at)
values
  ('10000000-0000-4000-b000-000000000001', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), 'en', 'English', 'Intermediário (B1)', now()),
  ('10000000-0000-4000-b000-000000000002', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000002'), 'en', 'English', 'Intermediário (B1)', now()),
  ('10000000-0000-4000-b000-000000000003', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), 'es', 'Spanish', 'Intermediário (B1)', now());

insert into public.words (id, user_id, language_profile_id, lemma, canonical_key, display_text, translation, review_state, review_due_at)
values
  ('30000000-0000-4000-b000-000000000001', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'hello', 'task9-owner-hello', 'hello', 'olá', 'learning', now()),
  ('30000000-0000-4000-b000-000000000002', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'outside', 'task9-owner-outside', 'outside', 'fora', 'new', '2040-01-01T00:00:00Z'),
  ('30000000-0000-4000-b000-000000000004', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'support', 'task9-owner-support', 'support', 'apoio', 'learning', now()),
  ('30000000-0000-4000-b000-000000000005', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'listen', 'task9-owner-listen', 'listen', 'escute', 'learning', now());
update public.users set current_streak=7 where auth_user_id='00000000-0000-4000-b000-000000000001';
insert into public.words(user_id,language_profile_id,lemma,canonical_key,display_text,translation,review_state)
select '00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000001','legacy-null-'||g,
  'task9-null-'||g,'legacy-null-'||g,'legado',null from generate_series(1,21) g;
insert into public.conversations(user_id,language_profile_id,interaction_mode,status,started_at,ended_at,duration_seconds)
values('00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000003','conversation','completed',now()-interval '20 minutes',now(),1200);
insert into public.practice_sessions(user_id,language_profile_id,type,focus,status,started_at,ended_at,duration_seconds,selected_word_count,created_at,updated_at)
values('00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000003','new_words','{}','completed',now()-interval '20 minutes',now(),1200,10,now()-interval '20 minutes',now());
insert into public.word_senses(id,user_id,word_id,sense_key,translation,is_primary,sense_order,review_state,review_due_at,review_interval_days,review_ease,review_streak,lapse_count,learning_step)
values('31000000-0000-4000-b000-000000000001','00000000-0000-4000-a000-000000000001','30000000-0000-4000-b000-000000000001','task9-hello-sense','olá',true,1,'learning',now(),1,2.3,0,0,0);

insert into public.practice_sessions (id, user_id, language_profile_id, type, focus, status, started_at, created_at, updated_at)
values
  ('20000000-0000-4000-b000-000000000001', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'flashcards', '{}', 'active', now(), now(), now()),
  ('20000000-0000-4000-b000-000000000002', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'conversation', '{}', 'active', now(), now(), now()),
  ('20000000-0000-4000-b000-000000000008', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '10000000-0000-4000-b000-000000000001', 'new_words', '{}', 'active', now(), now(), now());

insert into public.flashcards (id, user_id, practice_session_id, target_word_id, supporting_word_ids, card_type, prompt, expected_answer, accepted_answers, initial_position, created_at)
values
 ('40000000-0000-4000-b000-000000000001', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '20000000-0000-4000-b000-000000000001', '30000000-0000-4000-b000-000000000001', '["30000000-0000-4000-b000-000000000004"]'::jsonb, 'target_to_native', 'hello', 'olá', '[]'::jsonb, 0, now()),
 ('40000000-0000-4000-b000-000000000002', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '20000000-0000-4000-b000-000000000001', '30000000-0000-4000-b000-000000000005', '[]'::jsonb, 'listening', '', 'escute', '[]'::jsonb, 1, now()),
 ('40000000-0000-4000-b000-000000000008', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '20000000-0000-4000-b000-000000000008', '30000000-0000-4000-b000-000000000001', '[]'::jsonb, 'target_to_native', 'hello', 'olá', '[]'::jsonb, 0, now()),
 ('40000000-0000-4000-b000-000000000007', (select id from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), '20000000-0000-4000-b000-000000000008', '30000000-0000-4000-b000-000000000001', '[]'::jsonb, 'target_to_native', 'hello again', 'olá', '[]'::jsonb, 1, now());
update public.flashcards set target_sense_id='31000000-0000-4000-b000-000000000001' where id='40000000-0000-4000-b000-000000000001';

select ok(not has_table_privilege('authenticated', 'public.flashcard_completion_effects', 'select'), 'authenticated cannot select the private ledger');
select ok(not has_table_privilege('authenticated', 'public.flashcard_completion_effects', 'insert'), 'authenticated cannot insert into the private ledger');
select ok(not has_table_privilege('authenticated', 'public.flashcard_session_operations', 'select'), 'authenticated cannot inspect operation leases');
select ok(not has_table_privilege('authenticated', 'public.flashcard_session_operations', 'insert'), 'authenticated cannot forge operation leases');
select ok(not has_table_privilege('authenticated', 'public.flashcard_attempts', 'insert'), 'authenticated cannot insert authoritative attempts directly');
select ok(not has_table_privilege('authenticated', 'public.flashcard_attempts', 'update'), 'authenticated cannot rewrite authoritative attempts directly');
select ok(not has_table_privilege('authenticated', 'public.flashcard_test_faults', 'insert'), 'authenticated cannot enable the test-only fault hook');
select ok(has_function_privilege('authenticated', 'public.record_flashcard_attempt(text,uuid,text,text,integer,text,text,text,boolean,boolean,boolean,integer,integer,boolean,boolean)', 'execute'), 'authenticated records attempts only through the queue-checking RPC');
select ok(has_function_privilege('authenticated', 'public.complete_flashcard_practice_durable(text,uuid,text)', 'execute'), 'authenticated may call only the opaque completion boundary');
select ok(not has_function_privilege('anon', 'public.complete_flashcard_practice_durable(text,uuid,text)', 'execute'), 'anon cannot complete');
select is((public.flashcard_adaptive_review(
  '{"familiarity_score":4,"review_interval_days":1,"review_ease":2.3,"review_streak":0,"lapse_count":0,"learning_step":0,"review_state":"learning"}',
  '[{"rating":"hard","responseTimeMs":2400,"cardType":"native_to_target"}]','2026-09-12T12:00:00Z','UTC','golden-word')->>'review_ease'),'2.22','SQL hard vector matches the shared adaptive rule');
select is((public.flashcard_adaptive_review(
  '{"familiarity_score":4,"review_interval_days":1,"review_ease":2.3,"review_streak":0,"lapse_count":0,"learning_step":0,"review_state":"learning"}',
  '[{"rating":"hard","responseTimeMs":2400,"cardType":"native_to_target"},{"rating":"good","responseTimeMs":2000,"cardType":"native_to_target"}]','2026-09-12T12:00:00Z','UTC','golden-word')->>'average_response_time_ms'),'2200','SQL fold preserves global attempt order');
select is(public.flashcard_normalize_answer(U&'si\0301'),public.flashcard_normalize_answer('sí'),'decomposed Unicode answer matches the NFC expected answer');
select is(public.flashcard_strip_diacritics(U&'si\0301'),public.flashcard_strip_diacritics('sí'),'NFD and NFC accent comparison share one canonical form');
select is(public.flashcard_normalize_answer('L’AMOUR'),E'l\'amour','curly apostrophes normalize like the shared contract');
select is(public.flashcard_normalize_answer('。你好！'),'你好','CJK peripheral punctuation normalizes like the shared contract');

-- W/M discriminant: A1F,B1F,C1H,D1H,A2H,B2F,E1F,C2G,D2G,B3G.
-- A3 and E2 are both due at global index 10; stable queue sequence makes A3 next.
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-b000-000000000009','00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000001','flashcards','{}','failed',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
select ('40000000-0000-4000-b000-00000000009'||g)::uuid,'00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009',
  '30000000-0000-4000-b000-000000000001','[]','target_to_native',chr(64+g),'olá','[]',g-1,now()
from generate_series(1,5) g;
insert into public.flashcard_attempts(user_id,practice_session_id,flashcard_id,presentation_number,client_attempt_id,final_rating,created_at)
values
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000091',1,'task9-q-a1','forgot','2026-09-12T10:00:01Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000092',1,'task9-q-b1','forgot','2026-09-12T10:00:02Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000093',1,'task9-q-c1','hard','2026-09-12T10:00:03Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000094',1,'task9-q-d1','hard','2026-09-12T10:00:04Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000091',2,'task9-q-a2','hard','2026-09-12T10:00:05Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000092',2,'task9-q-b2','forgot','2026-09-12T10:00:06Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000095',1,'task9-q-e1','forgot','2026-09-12T10:00:07Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000093',2,'task9-q-c2','good','2026-09-12T10:00:08Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000094',2,'task9-q-d2','good','2026-09-12T10:00:09Z'),
 ('00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000009','40000000-0000-4000-b000-000000000092',3,'task9-q-b3','good','2026-09-12T10:00:10Z');
select is(public.flashcard_expected_next('20000000-0000-4000-b000-000000000009')->>'cardId','40000000-0000-4000-b000-000000000091','A3 wins the eligible dueAfterIndex tie before E2');
select is((public.flashcard_expected_next('20000000-0000-4000-b000-000000000009')->>'presentationNumber')::integer,3,'the stable tied item is A presentation 3');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
reset role;
insert into public.flashcard_test_faults(session_id,user_id,stage)
values('20000000-0000-4000-b000-000000000008','00000000-0000-4000-a000-000000000001','new_words_after_insert');
set local role authenticated;
select set_config('app.flashcard_test_mode','on',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select throws_ok($$select public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000008","client_attempt_id":"task8-response-lost","user_answer":"olá","normalized_answer":"olá","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"judgment_json":{"verdict":"correct"}}')$$,'P0001','flashcard_test_fault_new_words_after_insert','Task 8 insert fault executes before any split client effect');
reset role;
select is((select count(*)::integer from public.flashcard_attempts where client_attempt_id='task8-response-lost'),0,'Task 8 insert fault rolls back the attempt');
select is((select count(*)::integer from public.app_events where payload->>'client_attempt_id'='task8-response-lost'),0,'Task 8 insert fault leaves no event');
delete from public.flashcard_test_faults where session_id='20000000-0000-4000-b000-000000000008';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
create temp table task8_rpc_results(call_order integer,payload jsonb);
insert into task8_rpc_results values(1,public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000008","client_attempt_id":"task8-response-lost","user_answer":"olá","normalized_answer":"olá","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"used_speech":true,"audio_replay_count":2,"judgment_json":{"verdict":"correct","feedback":"winner"}}'));
insert into task8_rpc_results values(2,public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000008","client_attempt_id":"task8-response-lost","user_answer":"loser","normalized_answer":"loser","match_result":"incorrect","suggested_rating":"forgot","final_rating":"forgot","was_correct":false,"response_time_ms":9999,"judgment_json":{"verdict":"incorrect","feedback":"loser"}}'));
select is((select payload->>'status' from task8_rpc_results where call_order=1),'recorded','Task 8 creates the stable attempt once');
select is((select payload->>'status' from task8_rpc_results where call_order=2),'existing','Task 8 retry explicitly returns the existing committed attempt');
select is((select payload#>>'{attempt,fields,judgment_json,feedback}' from task8_rpc_results where call_order=2),'winner','Task 8 existing response returns the persisted winning judgment');
select is((select payload#>>'{attempt,fields,final_rating}' from task8_rpc_results where call_order=2),'good','Task 8 existing response ignores the losing local rating');
select is((select payload#>>'{attempt,fields,response_time_ms}' from task8_rpc_results where call_order=2),'1200','Task 8 existing response returns persisted metrics');
select is((select count(*)::integer from public.flashcard_attempts where practice_session_id='20000000-0000-4000-b000-000000000008'),1,'Task 8 response retry persists one attempt');
select is((select count(*)::integer from public.app_events where event_name='new_words_attempt_judged' and payload->>'client_attempt_id'='task8-response-lost'),1,'Task 8 response retry emits one stable event');
select is((select review_applied from public.flashcard_attempts where client_attempt_id='task8-response-lost'),true,'Task 8 existing result is returned only after review is applied');
reset role;
create temp table task8_review_baseline as select review_streak from public.word_senses where id='31000000-0000-4000-b000-000000000001';
insert into public.flashcard_test_faults(session_id,user_id,stage)
values('20000000-0000-4000-b000-000000000008','00000000-0000-4000-a000-000000000001','new_words_after_review');
set local role authenticated;
select set_config('app.flashcard_test_mode','on',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select throws_ok($$select public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000007","client_attempt_id":"task8-crash-after-review","user_answer":"olá","normalized_answer":"olá","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"judgment_json":{"verdict":"correct"}}')$$,'P0001','flashcard_test_fault_new_words_after_review','Task 8 crash after review executes inside the attempt transaction');
reset role;
select is((select count(*)::integer from public.flashcard_attempts where client_attempt_id='task8-crash-after-review'),0,'Task 8 crash after review rolls back the attempt');
select is((select review_streak from public.word_senses where id='31000000-0000-4000-b000-000000000001'),(select review_streak from task8_review_baseline),'Task 8 crash after review rolls back SRS');
select is((select count(*)::integer from public.app_events where payload->>'client_attempt_id'='task8-crash-after-review'),0,'Task 8 crash after review emits no partial event');
delete from public.flashcard_test_faults where session_id='20000000-0000-4000-b000-000000000008';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select is((public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000007","client_attempt_id":"task8-crash-after-review","user_answer":"olá","normalized_answer":"olá","match_result":"exact","suggested_rating":"good","final_rating":"good","was_correct":true,"response_time_ms":1200,"judgment_json":{"verdict":"correct"}}')->>'status'),'recorded','Task 8 retry recovers the rolled-back attempt');
select is((public.record_new_words_attempt_durable('{"practice_session_id":"20000000-0000-4000-b000-000000000008","flashcard_id":"40000000-0000-4000-b000-000000000007","client_attempt_id":"task8-crash-after-review"}')->>'status'),'existing','Task 8 concurrent-style retry observes completed effects');
select is((select count(*)::integer from public.flashcard_attempts where client_attempt_id='task8-crash-after-review' and review_applied),1,'Task 8 recovery applies one review');
select is((select count(*)::integer from public.app_events where event_name='new_words_attempt_judged' and payload->>'client_attempt_id'='task8-crash-after-review'),1,'Task 8 recovery emits one event');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0001')->>'status'), 'queue_incomplete', 'incomplete session cannot complete');
select is((select xp_total from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'), 0, 'incomplete completion does not alter XP');
select is((select count(*)::integer from public.app_events where user_id = public.current_user_id() and event_name like 'flashcard_%'), 0, 'incomplete completion emits no flashcard event');
select is((select review_state from public.words where id = '30000000-0000-4000-b000-000000000001'), 'learning', 'incomplete completion does not alter review');
select is((select status from public.practice_sessions where id = '20000000-0000-4000-b000-000000000001'), 'active', 'incomplete session remains active');
reset role;
select is((select count(*)::integer from public.flashcard_completion_effects
  where session_id='20000000-0000-4000-b000-000000000001'), 0, 'incomplete completion creates no ledger row');
create temp table task9_rejected_review_baseline as
select last_rating from public.words where id='30000000-0000-4000-b000-000000000001';
grant select on task9_rejected_review_baseline to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000002', true);
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attacker-0001')->>'status'), 'not_found', 'attacker cannot poison the ledger');
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-0001', 'attempt')->>'status'), 'not_found', 'same public session id does not leak an operation promise across users');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000002', 'task9-wrong-profile')->>'status'), 'not_found', 'wrong profile is blocked');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000002', '10000000-0000-4000-b000-000000000001', 'task9-wrong-type-01')->>'status'), 'not_found', 'wrong session type is blocked');
select throws_ok(
  $$select public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-forged-plan', '{"score":100,"xp":99999}'::jsonb)$$,
  '42883', 'function public.complete_flashcard_practice_durable(unknown, unknown, unknown, jsonb) does not exist',
  'forged completion parameters are not accepted'
);

select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-good-0001', 'attempt')->>'status'), 'claimed', 'valid attempt claims the session lease');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-good-0001', '40000000-0000-4000-b000-000000000001', 2, 'olá', 'good', null, null, false, false, 1200, 0, false, false)->>'status'), 'queue_conflict', 'wrong global presentation order is rejected');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-good-0001', '40000000-0000-4000-b000-000000000002', 1, 'escute', 'good', null, null, false, false, 1200, 0, false, false)->>'status'), 'queue_conflict', 'wrong card in the global order is rejected');
select is((select count(*)::integer from public.flashcard_attempts where practice_session_id='20000000-0000-4000-b000-000000000001'),0,'rejected global order persists no attempt');
select is((select count(*)::integer from public.app_events where user_id=public.current_user_id() and event_name like 'flashcard_%'),0,'rejected global order emits no flashcard event or XP');
select is((select last_rating from public.words where id='30000000-0000-4000-b000-000000000001'),(select last_rating from task9_rejected_review_baseline),'rejected global order applies no review');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-good-0001', '40000000-0000-4000-b000-000000000001', 1, 'olá', 'good', null, null, false, false, 9000, 0, true, false)->>'status'), 'recorded', 'valid next presentation is derived and recorded');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-good-0001'), 'valid attempt releases its lease');
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-listen-attempt-01','attempt')->>'status'),'claimed','listening attempt claims the lease');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-listen-attempt-01','40000000-0000-4000-b000-000000000002',1,'escute','good',null,null,false,false,1000,0,false,true)->>'status'),'recorded','audio-failed listening attempt is persisted without applying review');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-listen-attempt-01'),'listening attempt releases the lease');
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-extra-after-good','attempt')->>'status'),'claimed','extra-attempt vector claims lease');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-extra-after-good','40000000-0000-4000-b000-000000000002',2,'escute','good',null,null,false,false,1000,0,false,false)->>'status'),'queue_conflict','extra presentation after good/easy is rejected');
select is((select count(*)::integer from public.flashcard_attempts where practice_session_id='20000000-0000-4000-b000-000000000001'),2,'extra presentation does not mutate the accepted history');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000001','10000000-0000-4000-b000-000000000001','task9-extra-after-good'),'extra-attempt vector releases lease');

select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-0001', 'attempt')->>'status'), 'claimed', 'attempt obtains the durable session lease');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0001')->>'status'), 'busy', 'attempt and completion serialize on the same session row and lease');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-attempt-0001'), 'attempt releases its lease');
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-undo-0000001', 'undo')->>'status'), 'claimed', 'undo obtains the same durable session lease');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0001')->>'status'), 'busy', 'undo and completion serialize');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-undo-0000001'), 'undo releases its lease');

select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0001')->>'status'), 'effects_completed', 'owner finalizes atomically');
reset role;
select is((select result->>'score' from public.flashcard_completion_effects where session_id = '20000000-0000-4000-b000-000000000001'), '100', 'result is derived from persisted attempts');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
select is((select status from public.practice_sessions where id = '20000000-0000-4000-b000-000000000001'), 'completed', 'session completion is durable');
select is((select last_rating from public.words where id = '30000000-0000-4000-b000-000000000001'), 'good', 'practiced target review is applied');
select is((select last_rating from public.word_senses where id='31000000-0000-4000-b000-000000000001'),'good','target sense receives the adaptive review');
select is((select last_rating from public.words where id='30000000-0000-4000-b000-000000000004'),'good','supporting word receives the same ordered attempt');
select is((select last_rating from public.words where id='30000000-0000-4000-b000-000000000005'),null,'audio-failed listening target is excluded from review');
reset role;
select is(((select result->>'reviewedWords' from public.flashcard_completion_effects where session_id='20000000-0000-4000-b000-000000000001'))::integer,2,'reviewedWords includes supporting and excludes failed listening');
select is(((select result->>'slowWords' from public.flashcard_completion_effects where session_id='20000000-0000-4000-b000-000000000001'))::integer,2,'slowWords includes every word id from the slow answer');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
select is((select review_due_at from public.words where id = '30000000-0000-4000-b000-000000000002'), '2040-01-01T00:00:00Z'::timestamptz, 'outside practiced set stays unchanged');
select ok((select xp_total from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001') >= 90, 'base and all newly eligible achievement XP are derived');
select is((select count(*)::integer from public.app_events where user_id = public.current_user_id() and event_name = 'flashcard_practice_completed'), 1, 'completion event is emitted exactly once');
select ok((select count(*)::integer from public.app_events where user_id = public.current_user_id() and event_name = 'xp_awarded') >= 2, 'base, selected quest and achievement XP events are derived');
select is((select count(*)::integer from public.engagement_achievements where user_id = public.current_user_id() and achievement_key = 'training_score_90'), 1, 'derived achievement is unlocked once');
select is((select count(*)::integer from public.engagement_achievements where user_id=public.current_user_id() and achievement_key in('streak_3','streak_7','training_score_90')),3,'the full catalog can unlock multiple achievements atomically');
select ok(not exists(select 1 from public.engagement_achievements where user_id=public.current_user_id() and achievement_key='words_25'),'null review_state does not count as a saved word');
select ok(not exists(select 1 from jsonb_array_elements_text((select quest_xp_keys from public.users where id=public.current_user_id())) awarded(key)
  where split_part(awarded.key,':',1) in ('finish_conversation','learn_words','practice_minutes')),'other-profile activity does not complete current-profile quests');
reset role;
select ok(not exists(
  with learner as (select id,(now() at time zone coalesce(nullif(timezone,''),'UTC'))::date local_day from public.users where id=public.current_user_id()),
  selected as (select q.key||':'||l.local_day::text award_key from learner l cross join lateral
    (select key from (values('finish_conversation'),('finish_training'),('sharp_training'),('learn_words'),('practice_minutes'),('clear_queue')) q(key)
      order by public.flashcard_rules_hash(l.id::text||':'||l.local_day::text||':'||q.key),q.key limit 3) q),
  paid as (select value award_key from public.users u cross join lateral jsonb_array_elements_text(u.quest_xp_keys) where u.id=public.current_user_id())
  select award_key from paid except select award_key from selected
),'only the three quests selected by the shared deterministic hash are paid');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0001')->>'status'), 'effects_completed', 'retry returns immutable winning result');
select is((select xp_total from public.users where auth_user_id = '00000000-0000-4000-b000-000000000001'),
  (select coalesce(sum((payload->>'amount')::integer),0)::integer from public.app_events where user_id=public.current_user_id() and event_name='xp_awarded'),
  'retry does not duplicate XP and XP equals its immutable event ledger');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000001', '10000000-0000-4000-b000-000000000001', 'task9-completion-0002')->>'status'), 'conflict', 'different completion id cannot replay effects');

reset role;
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-b000-000000000006','00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000001','flashcards','{}','active',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values('40000000-0000-4000-b000-000000000006','00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000006','30000000-0000-4000-b000-000000000001','[]','target_to_native','hello','olá','[]',0,now());
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000006','10000000-0000-4000-b000-000000000001','task9-hard-needs-retry','attempt')->>'status'),'claimed','hard retry vector claims lease');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000006','10000000-0000-4000-b000-000000000001','task9-hard-needs-retry','40000000-0000-4000-b000-000000000006',1,'olá','hard',null,null,false,false,2000,0,false,false)->>'status'),'recorded','hard presentation records the required retry');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000006','10000000-0000-4000-b000-000000000001','task9-hard-needs-retry'),'hard retry vector releases lease');
select is((public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000006','10000000-0000-4000-b000-000000000001','task9-missing-retry-01')->>'status'),'queue_incomplete','missing retry after hard/forgot cannot complete');
reset role;
select is((select count(*)::integer from public.flashcard_completion_effects where session_id='20000000-0000-4000-b000-000000000006'),0,'missing retry creates no completion ledger or effects');
update public.practice_sessions set status='failed' where id='20000000-0000-4000-b000-000000000006';

-- Real fault hook: enabled only by the migration/test owner, never by authenticated.
reset role;
insert into public.words(id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,review_state,review_due_at,familiarity_score,review_interval_days,review_ease,review_streak,lapse_count,learning_step)
values('30000000-0000-4000-b000-000000000003','00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000001','fault','task9-owner-fault','fault','falha','learning',now(),4,1,2.3,0,0,0);
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-b000-000000000005','00000000-0000-4000-a000-000000000001','10000000-0000-4000-b000-000000000001','flashcards','{}','active',now(),now(),now());
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
values('40000000-0000-4000-b000-000000000005','00000000-0000-4000-a000-000000000001','20000000-0000-4000-b000-000000000005','30000000-0000-4000-b000-000000000003','[]','target_to_native','fault','falha','[]',0,now());
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select is((public.claim_flashcard_session_operation('20000000-0000-4000-b000-000000000005','10000000-0000-4000-b000-000000000001','task9-fault-attempt-1','attempt')->>'status'),'claimed','fault vector attempt claims lease');
select is((public.record_flashcard_attempt('20000000-0000-4000-b000-000000000005','10000000-0000-4000-b000-000000000001','task9-fault-attempt-1','40000000-0000-4000-b000-000000000005',1,'falha','good',null,null,false,false,1200,0,false,false)->>'status'),'recorded','fault vector has a server-valid complete queue');
select ok(public.release_flashcard_session_operation('20000000-0000-4000-b000-000000000005','10000000-0000-4000-b000-000000000001','task9-fault-attempt-1'),'fault vector releases lease');
reset role;
update public.words set familiarity_score=4,review_interval_days=1,review_ease=2.3,review_streak=0,lapse_count=0,learning_step=0,last_rating=null,last_reviewed_at=null,review_state='learning'
 where id='30000000-0000-4000-b000-000000000003';
update public.flashcard_attempts set review_applied=false where practice_session_id='20000000-0000-4000-b000-000000000005';
create temp table task9_fault_baseline as
 select (select xp_total from public.users where id='00000000-0000-4000-a000-000000000001') xp,
        (select count(*) from public.app_events where user_id='00000000-0000-4000-a000-000000000001') events,
        (select count(*) from public.engagement_achievements where user_id='00000000-0000-4000-a000-000000000001') achievements;
insert into public.flashcard_test_faults(session_id,user_id,stage) values
 ('20000000-0000-4000-b000-000000000005','00000000-0000-4000-a000-000000000001','after_reviews');
set local role authenticated;
select set_config('app.flashcard_test_mode','on',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select throws_ok($$select public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000005','10000000-0000-4000-b000-000000000001','task9-fault-complete-1')$$,'P0001','flashcard_test_fault_after_reviews','after_reviews fault executes inside the RPC');
reset role;
select is((select count(*)::integer from public.flashcard_completion_effects where session_id='20000000-0000-4000-b000-000000000005'),0,'after_reviews rolls back ledger');
select is((select review_applied from public.flashcard_attempts where practice_session_id='20000000-0000-4000-b000-000000000005'),false,'after_reviews rolls back attempt recovery');
select is((select familiarity_score from public.words where id='30000000-0000-4000-b000-000000000003'),4::numeric,'after_reviews rolls back adaptive review fields');
delete from public.flashcard_test_faults where session_id='20000000-0000-4000-b000-000000000005';
insert into public.flashcard_test_faults(session_id,user_id,stage) values
 ('20000000-0000-4000-b000-000000000005','00000000-0000-4000-a000-000000000001','after_effects');
set local role authenticated;
select set_config('app.flashcard_test_mode','on',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
select throws_ok($$select public.complete_flashcard_practice_durable('20000000-0000-4000-b000-000000000005','10000000-0000-4000-b000-000000000001','task9-fault-complete-1')$$,'P0001','flashcard_test_fault_after_effects','after_effects fault executes after all writes');
reset role;
select is((select xp_total from public.users where id='00000000-0000-4000-a000-000000000001'),(select xp from task9_fault_baseline),'fault rolls back XP');
select is((select count(*) from public.app_events where user_id='00000000-0000-4000-a000-000000000001'),(select events from task9_fault_baseline),'fault rolls back events');
select is((select count(*) from public.engagement_achievements where user_id='00000000-0000-4000-a000-000000000001'),(select achievements from task9_fault_baseline),'fault rolls back achievements');
select is((select count(*)::integer from public.flashcard_completion_effects where session_id='20000000-0000-4000-b000-000000000005'),0,'fault rolls back ledger');
select is((select status from public.practice_sessions where id='20000000-0000-4000-b000-000000000005'),'active','fault leaves the session recoverable');
delete from public.flashcard_test_faults where session_id='20000000-0000-4000-b000-000000000005';
update public.practice_sessions set status='failed' where id='20000000-0000-4000-b000-000000000005';

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-b000-000000000001', true);
select lives_ok(
  $$insert into public.practice_sessions (id, user_id, language_profile_id, type, focus, status, started_at, created_at, updated_at)
    values ('20000000-0000-4000-b000-000000000003', public.current_user_id(), '10000000-0000-4000-b000-000000000001', 'flashcards', '{}', 'active', now(), now(), now())$$,
  'first retrain claims the only live session slot'
);
select throws_ok(
  $$insert into public.practice_sessions (id, user_id, language_profile_id, type, focus, status, started_at, created_at, updated_at)
    values ('20000000-0000-4000-b000-000000000004', public.current_user_id(), '10000000-0000-4000-b000-000000000001', 'flashcards', '{}', 'preparing', now(), now(), now())$$,
  '23505', null,
  'two retrains across instances create at most one live session'
);

select * from finish();
rollback;
