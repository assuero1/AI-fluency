-- QA-only, repeatable RPC timing with 10/30 cards and 5,000 prior sessions.
-- EXPLAIN ANALYZE executes the completion; the outer transaction rolls it back.
begin;
set local search_path=public;
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-d200-000000000013','task13-plan@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d200-000000000013',
  (select id from public.users where auth_user_id='00000000-0000-4000-d200-000000000013'),
  'en','English','Intermediário (B1)',now());
create temp table task13_plan_words(ordinal integer primary key, word_id uuid not null, card_id uuid not null);
insert into task13_plan_words
select g,gen_random_uuid(),gen_random_uuid() from generate_series(1,30) g;
insert into public.words(id,user_id,language_profile_id,lemma,display_text,translation,review_state)
select w.word_id,u.id,'10000000-0000-4000-d200-000000000013',
  'task13-plan-'||w.ordinal,'task13-plan-'||w.ordinal,'tradução','review'
from task13_plan_words w cross join public.users u
where u.auth_user_id='00000000-0000-4000-d200-000000000013';
-- These rows give aggregate achievement/quest queries a nontrivial history.
insert into public.practice_sessions(user_id,language_profile_id,type,focus,status,started_at,ended_at,duration_seconds,created_at,updated_at)
select u.id,'10000000-0000-4000-d200-000000000013','conversation','{}','completed',
  now()-interval '1 day',now()-interval '1 day',120,greatest(now()-interval '1 day',now()-g*interval '1 second'),now()
from generate_series(1,5000) g cross join public.users u
where u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.app_events(user_id,event_name,payload,created_at)
select u.id,'task13_plan_history','{}'::jsonb,now()-g*interval '1 second'
from generate_series(1,5000) g cross join public.users u
where u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
select '20000000-0000-4000-d200-000000000010',u.id,
 '10000000-0000-4000-d200-000000000013','flashcards','{}','active',now(),now(),now()
from public.users u where u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
select w.card_id,u.id,'20000000-0000-4000-d200-000000000010',w.word_id,'[]'::jsonb,
 'target_to_native','task13-plan-'||w.ordinal,'tradução','[]'::jsonb,w.ordinal-1,now()
from task13_plan_words w cross join public.users u
where w.ordinal<=10 and u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.flashcard_attempts(user_id,practice_session_id,flashcard_id,word_id,presentation_number,client_attempt_id,final_rating,was_correct,response_time_ms,created_at)
select u.id,'20000000-0000-4000-d200-000000000010',w.card_id,w.word_id,1,
 'task13-plan-10-'||w.ordinal,'good',true,1200,now()+w.ordinal*interval '1 millisecond'
from task13_plan_words w cross join public.users u
where w.ordinal<=10 and u.auth_user_id='00000000-0000-4000-d200-000000000013';
create temp table task13_plans(card_count integer, plan jsonb);
grant insert,select on task13_plans to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d200-000000000013',true);
do $$ declare v_plan jsonb; begin
  execute $sql$EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    select public.complete_flashcard_practice_durable('20000000-0000-4000-d200-000000000010',
      '10000000-0000-4000-d200-000000000013','task13-plan-completion-10')$sql$ into v_plan;
  insert into task13_plans values(10,v_plan);
end $$;
reset role;
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
select '20000000-0000-4000-d200-000000000030',u.id,
 '10000000-0000-4000-d200-000000000013','flashcards','{}','active',now(),now(),now()
from public.users u where u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.flashcards(id,user_id,practice_session_id,target_word_id,supporting_word_ids,card_type,prompt,expected_answer,accepted_answers,initial_position,created_at)
select gen_random_uuid(),u.id,'20000000-0000-4000-d200-000000000030',w.word_id,'[]'::jsonb,
 'target_to_native','task13-plan-'||w.ordinal,'tradução','[]'::jsonb,w.ordinal-1,now()
from task13_plan_words w cross join public.users u
where u.auth_user_id='00000000-0000-4000-d200-000000000013';
insert into public.flashcard_attempts(user_id,practice_session_id,flashcard_id,word_id,presentation_number,client_attempt_id,final_rating,was_correct,response_time_ms,created_at)
select u.id,c.practice_session_id,c.id,c.target_word_id,1,
 'task13-plan-30-'||c.initial_position,'good',true,1200,now()+c.initial_position*interval '1 millisecond'
from public.flashcards c cross join public.users u
where c.practice_session_id='20000000-0000-4000-d200-000000000030'
  and u.auth_user_id='00000000-0000-4000-d200-000000000013';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d200-000000000013',true);
do $$ declare v_plan jsonb; begin
  execute $sql$EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    select public.complete_flashcard_practice_durable('20000000-0000-4000-d200-000000000030',
      '10000000-0000-4000-d200-000000000013','task13-plan-completion-30')$sql$ into v_plan;
  insert into task13_plans values(30,v_plan);
end $$;
reset role;
select card_count,
  round((plan->0->>'Execution Time')::numeric,3) as execution_ms,
  (plan->0->'Plan'->>'Shared Hit Blocks')::integer as shared_hit_blocks,
  (plan->0->'Plan'->>'Shared Read Blocks')::integer as shared_read_blocks,
  (plan->0->'Plan'->>'Temp Written Blocks')::integer as temp_written_blocks,
  (select status from public.practice_sessions where id=case when card_count=10
    then '20000000-0000-4000-d200-000000000010'::uuid
    else '20000000-0000-4000-d200-000000000030'::uuid end) as completion_status
from task13_plans order by card_count;
rollback;
