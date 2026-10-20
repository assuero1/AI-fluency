begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(14);
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-a015-000000000001','adoption-owner@example.invalid','x',now(),'{}',now(),now()),
       ('00000000-0000-4000-a015-000000000002','adoption-other@example.invalid','x',now(),'{}',now(),now());
update public.users set timezone='America/Sao_Paulo' where auth_user_id='00000000-0000-4000-a015-000000000001';
insert into public.language_profiles(id,user_id,language_code,language_name,level)
select '10000000-0000-4000-a015-000000000001',id,'en','English','Intermediário (B1)' from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
insert into public.conversations(id,user_id,language_profile_id,status,started_at,ended_at)
select '20000000-0000-4000-a015-000000000001',id,'10000000-0000-4000-a015-000000000001','completed','2026-10-12T01:00:00Z','2026-10-12T01:30:00Z'
from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
insert into public.words(id,user_id,language_profile_id,lemma,total_uses,vocabulary_adopted_from_conversation_id)
select '30000000-0000-4000-a015-000000000001',id,'10000000-0000-4000-a015-000000000001','work',0,'20000000-0000-4000-a015-000000000001'
from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
select ok(not has_function_privilege('anon','public.apply_vocabulary_adoptions_to_feedback(uuid)','execute'),'anon cannot apply adoption');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-a015-000000000002',true);
select throws_ok($$select public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001')$$,'42501','completed_conversation_not_found','other tenant rejected');
select set_config('request.jwt.claim.sub','00000000-0000-4000-a015-000000000001',true);
select is(public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001'),0,'origin alone is not credited before usage commits');
reset role;
insert into public.word_usage_summaries(user_id,word_id,conversation_id,usage_key,correct_use_count)
select id,'30000000-0000-4000-a015-000000000001','20000000-0000-4000-a015-000000000001','adoption-fixture',1
from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
set local role authenticated;
select throws_ok($$select public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001')$$,'P0002','daily_feedback_not_ready','missing feedback remains retryable');
select ok((select vocabulary_adoption_feedback_applied_at is null from public.words where id='30000000-0000-4000-a015-000000000001'),'missing feedback preserves pending origin');
reset role;
-- date is timestamptz; UTC midnight is the established serialization of a DATE
-- key. Session ended 22:30 Sao Paulo on Oct 11, even when retried days later.
insert into public.daily_feedbacks(id,user_id,language_profile_id,date,new_words_count)
select '60000000-0000-4000-a015-000000000001',id,'10000000-0000-4000-a015-000000000001','2026-10-11T00:00:00Z',4
from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
create function pg_temp.reject_adoption_feedback() returns trigger language plpgsql as $$begin raise exception 'injected feedback failure'; end$$;
create trigger audit_adoption_feedback_failure before update on public.daily_feedbacks for each row execute function pg_temp.reject_adoption_feedback();
set local role authenticated;
select throws_ok($$select public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001')$$,'P0001','injected feedback failure','feedback failure rolls back adoption application');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a015-000000000001'),4,'feedback counter unchanged after failure');
select ok((select vocabulary_adoption_feedback_applied_at is null from public.words where id='30000000-0000-4000-a015-000000000001'),'marker remains pending after failure');
reset role;
drop trigger audit_adoption_feedback_failure on public.daily_feedbacks;
set local role authenticated;
select is(public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001'),1,'retry adopts once');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a015-000000000001'),5,'correct local session day receives one word');
select ok((select vocabulary_adoption_feedback_applied_at is not null from public.words where id='30000000-0000-4000-a015-000000000001'),'marker committed with feedback');
select is(public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001'),0,'repeat after lost response returns no new application');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a015-000000000001'),5,'successful retries never duplicate feedback');
reset role;
insert into public.words(id,user_id,language_profile_id,lemma,total_uses)
select '30000000-0000-4000-a015-000000000002',id,'10000000-0000-4000-a015-000000000001','known',7
from public.users where auth_user_id='00000000-0000-4000-a015-000000000001';
set local role authenticated;
select is(public.apply_vocabulary_adoptions_to_feedback('20000000-0000-4000-a015-000000000001'),0,'legacy word without origin is never inferred as adoption');
select * from finish();
rollback;
