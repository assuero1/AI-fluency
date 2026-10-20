begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-d400-000000000024','task24-owner@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d400-000000000024',
 (select id from public.users where auth_user_id='00000000-0000-4000-d400-000000000024'),
 'en','English','Intermediário (B1)',now());
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d400-000000000024',
 (select id from public.users where auth_user_id='00000000-0000-4000-d400-000000000024'),
 '10000000-0000-4000-d400-000000000024','new_words','{"count":3}','preparing',now(),now(),now());
create temp table task24_lease(id uuid);
grant insert,select on task24_lease to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d400-000000000024',true);
insert into task24_lease select (public.claim_new_words_generation_job(
 '20000000-0000-4000-d400-000000000024','10000000-0000-4000-d400-000000000024')->>'leaseId')::uuid;
select ok((select id is not null from task24_lease),'worker claims job');
select is(public.fail_new_words_generation_job('20000000-0000-4000-d400-000000000024',
 '10000000-0000-4000-d400-000000000024',gen_random_uuid(),'wrong lease'),false,
 'stale worker cannot fail another lease');
select is(public.fail_new_words_generation_job('20000000-0000-4000-d400-000000000024',
 '10000000-0000-4000-d400-000000000024',(select id from task24_lease),'test failure'),true,
 'owner can fail its own job atomically');
reset role;
select is((select stage from public.new_words_generation_jobs
 where session_id='20000000-0000-4000-d400-000000000024'),'failed',
 'terminal trigger synchronizes failed');
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d400-000000000025',
 (select id from public.users where auth_user_id='00000000-0000-4000-d400-000000000024'),
 '10000000-0000-4000-d400-000000000024','new_words','{"count":3}','preparing',now(),now(),now());
update public.practice_sessions set status='active' where id='20000000-0000-4000-d400-000000000025';
select is((select stage from public.new_words_generation_jobs
 where session_id='20000000-0000-4000-d400-000000000025'),'active',
 'activation updates job in the same transaction');
select * from finish();
rollback;
