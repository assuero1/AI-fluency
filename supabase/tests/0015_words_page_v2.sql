-- Apply migrations through 0015 in an isolated local database, then run this
-- transactional pgTAP contract. All fixtures roll back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-c000-000000000001', 'task12-owner@example.invalid', 'x', now(), '{}'::jsonb, now(), now()),
  ('00000000-0000-4000-c000-000000000002', 'task12-other@example.invalid', 'x', now(), '{}'::jsonb, now(), now());

insert into public.language_profiles (id, user_id, language_code, language_name, level, created_at)
values
  ('10000000-0000-4000-c000-000000000001', (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000001'), 'pt', 'Português', 'Intermediário (B1)', now()),
  ('10000000-0000-4000-c000-000000000002', (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000001'), 'en', 'English', 'Intermediário (B1)', now()),
  ('10000000-0000-4000-c000-000000000003', (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000002'), 'pt', 'Português', 'Intermediário (B1)', now());

-- Exact 45-row pagination/filter/search fixture. All timestamps tie so UUID is
-- the stable secondary order; ten are recent and the remaining 35 are old.
insert into public.words (
  id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,
  total_uses,first_used_at,last_used_at,review_due_at,last_reviewed_at,review_state
)
select
  ('30000000-0000-4000-c000-'||lpad(g::text,12,'0'))::uuid,
  (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000001'),
  '10000000-0000-4000-c000-000000000001',
  case
    when g=1 then 'ação'
    when g=2 then '100% literal'
    when g=3 then 'under_score'
    when g=4 then E'back\\slash'
    else 'palavra-'||g
  end,
  'task12-page-'||g,
  case
    when g=1 then 'Ação'
    when g=2 then '100% literal'
    when g=3 then 'under_score'
    when g=4 then E'back\\slash'
    else 'Palavra '||g
  end,
  case when g=1 then 'action' else 'translation '||g end,
  g,
  '2026-08-01T12:00:00Z',
  case when g<=10 then '2026-09-12T12:00:00Z'::timestamptz else '2026-08-01T12:00:00Z'::timestamptz end,
  case when g=1 then '2026-09-01T12:00:00Z'::timestamptz else '2027-01-01T12:00:00Z'::timestamptz end,
  case when g=1 then '2026-08-01T12:00:00Z'::timestamptz else null end,
  case when g=1 then 'review' else 'new' end
from generate_series(1,45) g;

insert into public.word_usage_summaries(user_id,word_id,usage_key,conversation_id,observed_count,correct_use_count,correction_count)
values(
  (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000001'),
  '30000000-0000-4000-c000-000000000001','task12-action-usage',null,2,3,1
);

-- The large fixture proves the RPC boundary itself still returns 20 rows and
-- aggregates in Postgres; it never crosses into the application process.
insert into public.words(id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,total_uses,first_used_at,last_used_at,review_state)
select
  ('40000000-0000-4000-c000-'||lpad(g::text,12,'0'))::uuid,
  (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000001'),
  '10000000-0000-4000-c000-000000000002','large-'||g,'task12-large-'||g,'Large '||g,'Grande '||g,0,
  '2026-09-01T12:00:00Z','2026-09-01T12:00:00Z','new'
from generate_series(1,10000) g;

insert into public.words(id,user_id,language_profile_id,lemma,canonical_key,display_text,translation,total_uses,first_used_at,last_used_at,review_state)
values(
  '50000000-0000-4000-c000-000000000001',
  (select id from public.users where auth_user_id='00000000-0000-4000-c000-000000000002'),
  '10000000-0000-4000-c000-000000000003','segredo','task12-other-secret','Segredo','Secret',0,now(),now(),'new'
);

select ok(has_function_privilege('authenticated','public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz)','execute'),'authenticated may execute the scoped page RPC');
select ok(not has_function_privilege('anon','public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz)','execute'),'anon cannot execute the page RPC');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-c000-000000000001',true);

select is(jsonb_array_length(public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',1,20,'2026-09-13T12:00:00Z')->'words'),20,'page 1 returns exactly 20 of 45');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',3,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,45,'aggregate count covers 45 without transferring them');
select is(jsonb_array_length(public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',3,20,'2026-09-13T12:00:00Z')->'words'),5,'page 3 returns the 5-row boundary');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',99,20,'2026-09-13T12:00:00Z')->>'page')::integer,3,'out-of-range page clamps to the last page');
select is(public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',1,20,'2026-09-13T12:00:00Z')#>>'{words,0,id}','30000000-0000-4000-c000-000000000001','UUID is a stable secondary key for timestamp ties');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',1,20,'2026-09-13T12:00:00Z')#>>'{words,0,totalUses}')::integer,1,'stored total uses preserves the web field contract');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','',1,20,'2026-09-13T12:00:00Z')#>>'{words,0,correctUses}')::integer,3,'derived correct uses takes the maximum of stored and aggregate uses');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','recent','',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,10,'recent filter is evaluated in the database');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','corrected','',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'corrected aggregate filter is evaluated in the database');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','review','',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'review filter uses due/correction aggregate semantics');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','acao',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'accent-insensitive search matches Ação with acao');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','%',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'literal percent search does not become a wildcard');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all','_',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'literal underscore search does not become a wildcard');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000001','all',E'back\\slash',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'literal backslash search is escaped exactly once');
select is(jsonb_array_length(public.get_words_page_v2('10000000-0000-4000-c000-000000000002','all','',1,20,'2026-09-13T12:00:00Z')->'words'),20,'10000-row scope still transfers only 20 rows');
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000002','all','',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,10000,'10000-row aggregate remains exact inside Postgres');
select throws_ok(
  $$select public.get_words_page_v2('10000000-0000-4000-c000-000000000003','all','',1,20,'2026-09-13T12:00:00Z')$$,
  'P0002','profile not found','owner cannot inspect another tenant profile'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-c000-000000000002',true);
select is((public.get_words_page_v2('10000000-0000-4000-c000-000000000003','all','',1,20,'2026-09-13T12:00:00Z')->>'totalFiltered')::integer,1,'other tenant sees only its own profile');

select * from finish();
rollback;
