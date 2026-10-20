begin;
-- Synthetic fixtures only; the entire test rolls back, including Auth users.
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(14);
insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-a016-000000000001','feedback-day-owner@example.invalid','x',now(),'{}',now(),now()),
       ('00000000-0000-4000-a016-000000000002','feedback-day-other@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level)
select profile_id,id,'en','English','Intermediário (B1)' from public.users
cross join (values ('10000000-0000-4000-a016-000000000001'::uuid),('10000000-0000-4000-a016-000000000002'::uuid)) p(profile_id)
where auth_user_id='00000000-0000-4000-a016-000000000001';
insert into public.practice_sessions(id,user_id,language_profile_id,type,focus,status,started_at,selected_word_count)
select session_id,id,profile_id,'new_words','{}','active','2026-10-15T14:00:00Z',1 from public.users
cross join (values ('20000000-0000-4000-a016-000000000001'::uuid,'10000000-0000-4000-a016-000000000001'::uuid),
                   ('20000000-0000-4000-a016-000000000002'::uuid,'10000000-0000-4000-a016-000000000002'::uuid)) p(session_id,profile_id)
where auth_user_id='00000000-0000-4000-a016-000000000001';
insert into public.daily_feedbacks(id,user_id,language_profile_id,date,new_words_count)
select feedback_id,id,profile_id,day_value,initial_count from public.users
cross join (values
 ('60000000-0000-4000-a016-000000000001'::uuid,'10000000-0000-4000-a016-000000000001'::uuid,'2026-10-15T00:00:00Z'::timestamptz,1),
 ('60000000-0000-4000-a016-000000000002'::uuid,'10000000-0000-4000-a016-000000000001'::uuid,'2026-10-14T00:00:00Z'::timestamptz,7),
 ('60000000-0000-4000-a016-000000000003'::uuid,'10000000-0000-4000-a016-000000000002'::uuid,'2026-10-16T01:30:00Z'::timestamptz,4),
 ('60000000-0000-4000-a016-000000000004'::uuid,'10000000-0000-4000-a016-000000000002'::uuid,'2026-10-16T04:00:00Z'::timestamptz,9)
) p(feedback_id,profile_id,day_value,initial_count)
where auth_user_id='00000000-0000-4000-a016-000000000001';
-- Helpers call the actual atomic completion RPC; plans are synthetic and contain
-- zero XP/achievements so only the feedback-day behavior is under test.
create function pg_temp.complete_day_fixture(p_session text,p_profile uuid,p_key text,p_end timestamptz) returns jsonb language sql as $$
 select public.complete_new_words_practice_durable(p_session,p_profile,p_key,'{"wordCount":1}'::jsonb,p_end,158,4,2,50,0,
 '{"baseXp":{"amount":0},"achievementXp":0,"questAwards":[],"achievements":[],"feedback":{"dateKey":"2026-10-15","timeZone":"America/Sao_Paulo","wordCount":1},"completionEvent":{}}'::jsonb)
$$;
select ok(not has_function_privilege('anon','public.complete_new_words_practice_durable(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb)','execute'),'anon cannot complete');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-a016-000000000002',true);
select is((pg_temp.complete_day_fixture('20000000-0000-4000-a016-000000000001','10000000-0000-4000-a016-000000000001','day-key-owner-1','2026-10-15T15:00:00Z')->>'status'),'not_found','other owner cannot claim completion');
select set_config('request.jwt.claim.sub','00000000-0000-4000-a016-000000000001',true);
select is((pg_temp.complete_day_fixture('20000000-0000-4000-a016-000000000001','10000000-0000-4000-a016-000000000001','day-key-owner-1','2026-10-15T15:00:00Z')->>'status'),'effects_completed','UTC-midnight day-key completion succeeds');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000001'),2,'Oct15 UTC midnight remains Oct15 DATE key in Sao Paulo');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000002'),7,'Oct14 DATE key untouched');
select is((pg_temp.complete_day_fixture('20000000-0000-4000-a016-000000000001','10000000-0000-4000-a016-000000000001','day-key-owner-1','2026-10-15T15:00:00Z')->>'status'),'effects_completed','lost-response retry returns completed');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000001'),2,'redo completion does not apply feedback twice');
select is((pg_temp.complete_day_fixture('20000000-0000-4000-a016-000000000001','10000000-0000-4000-a016-000000000001','day-key-different','2026-10-15T15:00:00Z')->>'status'),'conflict','different completion ID conflicts');
select is((pg_temp.complete_day_fixture('20000000-0000-4000-a016-000000000002','10000000-0000-4000-a016-000000000002','day-key-owner-2','2026-10-16T01:00:00Z')->>'status'),'effects_completed','non-midnight boundary completion succeeds');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000003'),5,'Oct16 01:30Z instant belongs to Oct15 Sao Paulo');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000004'),9,'Oct16 local-day instant untouched');
select is((public.finalize_new_words_completion_effects('20000000-0000-4000-a016-000000000002','10000000-0000-4000-a016-000000000002','day-key-owner-2')->>'status'),'effects_completed','finalizer retry stays completed');
select is((select new_words_count from public.daily_feedbacks where id='60000000-0000-4000-a016-000000000003'),5,'boundary feedback remains single-applied');
reset role;
select is((select count(*)::integer from public.new_words_completion_effects where session_id in ('20000000-0000-4000-a016-000000000001','20000000-0000-4000-a016-000000000002') and state='effects_completed'),2,'one completed owned ledger per session');
select * from finish();
rollback;
