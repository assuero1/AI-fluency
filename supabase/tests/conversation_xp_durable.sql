begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at) values
 ('00000000-0000-4000-a010-000000000001','audit-xp-owner@example.invalid','x',now(),'{}',now(),now()),
 ('00000000-0000-4000-a010-000000000002','audit-xp-other@example.invalid','x',now(),'{}',now(),now());
update public.users set xp_total=0 where auth_user_id='00000000-0000-4000-a010-000000000001';
insert into public.conversations(id,user_id,status,completion_effects_pending) values
 ('10000000-0000-4000-a010-000000000001',(select id from public.users where auth_user_id='00000000-0000-4000-a010-000000000001'),'completed',true),
 ('10000000-0000-4000-a010-000000000002',(select id from public.users where auth_user_id='00000000-0000-4000-a010-000000000001'),'completed',false),
 ('10000000-0000-4000-a010-000000000003',(select id from public.users where auth_user_id='00000000-0000-4000-a010-000000000001'),'active',true),
 ('10000000-0000-4000-a010-000000000004',(select id from public.users where auth_user_id='00000000-0000-4000-a010-000000000001'),'completed',true);

-- A rejected ledger insert must roll back both XP and pending updates.
create function public.audit_xp_reject_event() returns trigger language plpgsql as $$
begin
 if new.payload->>'key'='conversation:10000000-0000-4000-a010-000000000004' then
   raise exception 'audit ledger failure' using errcode='23514';
 end if;
 return new;
end $$;
create trigger audit_xp_reject before insert on public.app_events for each row execute function public.audit_xp_reject_event();
select ok(not has_function_privilege('anon','public.award_conversation_xp_once(uuid)','execute'),'anonymous cannot award XP');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-a010-000000000002',true);
select throws_ok($$select public.award_conversation_xp_once('10000000-0000-4000-a010-000000000001')$$,'42501','completed conversation not found','other user cannot award owner XP');
select set_config('request.jwt.claim.sub','00000000-0000-4000-a010-000000000001',true);
select throws_ok($$select public.award_conversation_xp_once('10000000-0000-4000-a010-000000000003')$$,'42501','completed conversation not found','active conversation cannot award XP');
select is(public.award_conversation_xp_once('10000000-0000-4000-a010-000000000002'),0,'historical completed conversation is not repaid');
select is(public.award_conversation_xp_once('10000000-0000-4000-a010-000000000001'),25,'new completed conversation awards fixed 25 XP');
select is(public.award_conversation_xp_once('10000000-0000-4000-a010-000000000001'),0,'retry awards no XP');
select is((select xp_total from public.users where id=public.current_user_id()),25,'user has exactly one reward');
select is((select count(*)::integer from public.app_events where event_name='xp_awarded' and payload->>'key'='conversation:10000000-0000-4000-a010-000000000001'),1,'exactly one reward event exists');
select is((select completion_effects_pending from public.conversations where id='10000000-0000-4000-a010-000000000001'),false,'paid conversation clears pending');
select throws_ok($$select public.award_conversation_xp_once('10000000-0000-4000-a010-000000000004')$$,'23514','audit ledger failure','ledger failure aborts transaction');
select is((select xp_total from public.users where id=public.current_user_id()),25,'failed ledger leaves XP unchanged');
select is((select completion_effects_pending from public.conversations where id='10000000-0000-4000-a010-000000000004'),true,'failed award stays pending');
select * from finish();
rollback;
