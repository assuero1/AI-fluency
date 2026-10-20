begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);

insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values
 ('00000000-0000-4000-d000-000000000020','task20-owner@example.invalid','x',now(),'{}',now(),now()),
 ('00000000-0000-4000-d000-000000000021','task20-attacker@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d000-000000000020',
 (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000020'),
 'en','English','Intermediário (B1)',now());
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d000-000000000020',
 (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000020'),
 '10000000-0000-4000-d000-000000000020','new_words','{}','preparing',now(),now(),now());

select ok(not has_table_privilege('authenticated','public.new_words_content_inventory','select'),
 'authenticated cannot read private inventory');
select ok(not has_table_privilege('authenticated','public.new_words_content_inventory','insert'),
 'authenticated cannot poison private inventory directly');
create temp table task20_lease(id uuid);
grant select,insert on task20_lease to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000020',true);
insert into task20_lease select public.claim_new_words_inventory_build(
 '10000000-0000-4000-d000-000000000020','en','Intermediário (B1)',repeat('a',64));
select ok((select id is not null from task20_lease),'owner obtains one build lease');
select is(public.claim_new_words_inventory_build(
 '10000000-0000-4000-d000-000000000020','en','Intermediário (B1)',repeat('a',64)),
 null::uuid,'concurrent build does not obtain the same lease');
select is(public.finish_new_words_inventory_build(
 '10000000-0000-4000-d000-000000000020',(select id from task20_lease),
 'en','Intermediário (B1)',repeat('a',64),
 '[{"lemma":"bread","translation":"pão","partOfSpeech":"noun","sentences":[{"text":"I eat bread","translation":"eu como pão","word":"bread"}]}]'::jsonb),
 1,'validated build stores one candidate');
select is(jsonb_array_length(public.reserve_new_words_inventory(
 '20000000-0000-4000-d000-000000000020','10000000-0000-4000-d000-000000000020',
 'en','Intermediário (B1)',3)),1,'preparing session reserves the candidate');
select is(jsonb_array_length(public.reserve_new_words_inventory(
 '20000000-0000-4000-d000-000000000020','10000000-0000-4000-d000-000000000020',
 'en','Intermediário (B1)',3)),1,'same session receives its existing reservation');
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000021',true);
select is(jsonb_array_length(public.reserve_new_words_inventory(
 '20000000-0000-4000-d000-000000000020','10000000-0000-4000-d000-000000000020',
 'en','Intermediário (B1)',3)),0,'another tenant cannot read the reservation');
reset role;
update public.practice_sessions set status='failed' where id='20000000-0000-4000-d000-000000000020';
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,created_at,updated_at)
values('20000000-0000-4000-d000-000000000021',
 (select id from public.users where auth_user_id='00000000-0000-4000-d000-000000000020'),
 '10000000-0000-4000-d000-000000000020','new_words','{}','preparing',now(),now(),now());
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d000-000000000020',true);
select is(jsonb_array_length(public.reserve_new_words_inventory(
 '20000000-0000-4000-d000-000000000021','10000000-0000-4000-d000-000000000020',
 'en','Intermediário (B1)',3)),0,'a later session cannot reuse a reserved word');

select * from finish();
rollback;
