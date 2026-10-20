begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);

insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values
 ('00000000-0000-4000-d100-000000000021','task21-owner@example.invalid','x',now(),'{}',now(),now()),
 ('00000000-0000-4000-d100-000000000022','task21-other@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level,created_at)
values('10000000-0000-4000-d100-000000000021',
 (select id from public.users where auth_user_id='00000000-0000-4000-d100-000000000021'),
 'en','English','Intermediário (B1)',now());
insert into public.words(id,user_id,language_profile_id,lemma,display_text,translation)
values('20000000-0000-4000-d100-000000000021',
 (select id from public.users where auth_user_id='00000000-0000-4000-d100-000000000021'),
 '10000000-0000-4000-d100-000000000021','house','house','casa');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-d100-000000000021',true);
insert into public.flashcard_cloze_cache(user_id,language_profile_id,cache_key,target_word_id,sentence,translation)
values((select id from public.users where auth_user_id='00000000-0000-4000-d100-000000000021'),
 '10000000-0000-4000-d100-000000000021',repeat('a',64),
 '20000000-0000-4000-d100-000000000021','My house is here','Minha casa está aqui');
select is((select count(*)::integer from public.flashcard_cloze_cache),1,'owner can save and read cache');
select set_config('request.jwt.claim.sub','00000000-0000-4000-d100-000000000022',true);
select is((select count(*)::integer from public.flashcard_cloze_cache),0,'other tenant cannot read cache');
select throws_ok($$insert into public.flashcard_cloze_cache(user_id,language_profile_id,cache_key,target_word_id,sentence,translation)
 values((select id from public.users where auth_user_id='00000000-0000-4000-d100-000000000021'),
 '10000000-0000-4000-d100-000000000021',repeat('b',64),
 '20000000-0000-4000-d100-000000000021','My house is here','Minha casa está aqui')$$,
 '42501','new row violates row-level security policy for table "flashcard_cloze_cache"',
 'other tenant cannot poison cache');
select set_config('request.jwt.claim.sub','00000000-0000-4000-d100-000000000021',true);
select is((select count(*)::integer from public.flashcard_cloze_cache where expires_at>now()),1,'fresh cache is available');
select lives_ok($$update public.flashcard_cloze_cache set sentence='The house is here' where cache_key=repeat('a',64)$$,
 'owner can replace a cached phrase');
select * from finish();
rollback;
