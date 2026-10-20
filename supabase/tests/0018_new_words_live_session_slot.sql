begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-d000-000000000018','task18-slot@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d000-000000000018',
  (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000018'),
  'en','English','Intermediário (B1)',now());

insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d000-000000000018',
  (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000018'),
  '10000000-0000-4000-d000-000000000018','new_words','{}','preparing',now(),now(),now());
select throws_ok($$insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
  values('20000000-0000-4000-d000-000000000019',
    (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000018'),
    '10000000-0000-4000-d000-000000000018','new_words','{}','active',now(),now(),now())$$,
  '23505',null,'a preparing session holds the only live slot');

update public.practice_sessions set status='failed' where id='20000000-0000-4000-d000-000000000018';
select lives_ok($$insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
  values('20000000-0000-4000-d000-000000000019',
    (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000018'),
    '10000000-0000-4000-d000-000000000018','new_words','{}','active',now(),now(),now())$$,
  'failed releases the live slot');
select throws_ok($$update public.practice_sessions set status='active'
  where id='20000000-0000-4000-d000-000000000018'$$,
  '23505',null,'reactivating an old session cannot bypass the slot');

select * from finish();
rollback;
