begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values
 ('00000000-0000-4000-d300-000000000023','task23-owner@example.invalid','x',now(),'{}',now(),now()),
 ('00000000-0000-4000-d300-000000000024','task23-other@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d300-000000000023',
 (select id from public.users where auth_user_id='00000000-0000-4000-d300-000000000023'),
 'en','English','Intermediário (B1)',now());
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d300-000000000023',
 (select id from public.users where auth_user_id='00000000-0000-4000-d300-000000000023'),
 '10000000-0000-4000-d300-000000000023','new_words','{"count":3}','preparing',now(),now(),now());
select is((select stage from public.new_words_generation_jobs
 where session_id='20000000-0000-4000-d300-000000000023'),'queued','session insert enqueues job');
select ok(not has_table_privilege('authenticated','public.new_words_generation_jobs','select'),
 'job row stays private');
create temp table task23_claim(lease_id uuid);
grant insert,select on task23_claim to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000024',true);
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000023',
 '10000000-0000-4000-d300-000000000023')->>'status'),'not_found','another tenant cannot claim');
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000023',true);
insert into task23_claim select (public.claim_new_words_generation_job(
 '20000000-0000-4000-d300-000000000023','10000000-0000-4000-d300-000000000023')->>'leaseId')::uuid;
select ok((select lease_id is not null from task23_claim),'owner claims a lease');
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000023',
 '10000000-0000-4000-d300-000000000023')->>'status'),'busy','simultaneous worker cannot duplicate');
select ok(public.set_new_words_generation_stage('20000000-0000-4000-d300-000000000023',
 '10000000-0000-4000-d300-000000000023',(select lease_id from task23_claim),'persisting'),
 'claimed worker records persisting phase');
reset role;
update public.new_words_generation_jobs set leased_until=now()-interval '1 second'
where session_id='20000000-0000-4000-d300-000000000023';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000023',true);
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000023',
 '10000000-0000-4000-d300-000000000023')->>'status'),'claimed',
 'expired empty job can be reclaimed once');
reset role;
update public.new_words_generation_jobs set leased_until=now()-interval '1 second'
where session_id='20000000-0000-4000-d300-000000000023';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000023',true);
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000023',
 '10000000-0000-4000-d300-000000000023')->>'status'),'failed',
 'third attempt exhausts retry budget');
select is((select status from public.practice_sessions
 where id='20000000-0000-4000-d300-000000000023'),'failed',
 'exhausted session becomes actionable');
reset role;
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d300-000000000025',
 (select id from public.users where auth_user_id='00000000-0000-4000-d300-000000000023'),
 '10000000-0000-4000-d300-000000000023','new_words','{"count":3}','preparing',now(),now(),now());
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000023',true);
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000025',
 '10000000-0000-4000-d300-000000000023')->>'status'),'claimed','partial fixture gets first lease');
reset role;
insert into public.words(id,user_id,language_profile_id,lemma,display_text,translation)
values('30000000-0000-4000-d300-000000000025',
 (select id from public.users where auth_user_id='00000000-0000-4000-d300-000000000023'),
 '10000000-0000-4000-d300-000000000023','bread','bread','pão');
insert into public.flashcards(user_id,practice_session_id,target_word_id,card_type,prompt,expected_answer,initial_position)
values((select id from public.users where auth_user_id='00000000-0000-4000-d300-000000000023'),
 '20000000-0000-4000-d300-000000000025','30000000-0000-4000-d300-000000000025',
 'translation','bread','pão',0);
update public.new_words_generation_jobs set leased_until=now()-interval '1 second'
where session_id='20000000-0000-4000-d300-000000000025';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d300-000000000023',true);
select is((public.claim_new_words_generation_job('20000000-0000-4000-d300-000000000025',
 '10000000-0000-4000-d300-000000000023')->>'status'),'failed',
 'expired job with partial cards is not retried');
select is((select status from public.practice_sessions
 where id='20000000-0000-4000-d300-000000000025'),'failed',
 'partial-card session is never activated');
select * from finish();
rollback;
