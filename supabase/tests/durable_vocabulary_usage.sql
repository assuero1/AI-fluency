begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-4000-a005-000000000001','vocab-owner@example.invalid','x',now(),'{}',now(),now()),
       ('00000000-0000-4000-a005-000000000002','vocab-other@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level)
select '10000000-0000-4000-a005-000000000001',id,'en','English','Intermediário (B1)'
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
insert into public.conversations(id,user_id,language_profile_id,status,started_at)
select '20000000-0000-4000-a005-000000000001',id,'10000000-0000-4000-a005-000000000001','completed',now()
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
insert into public.words(id,user_id,language_profile_id,lemma,total_uses,forms_json)
select '30000000-0000-4000-a005-000000000001',id,'10000000-0000-4000-a005-000000000001','work',7,'[]'
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
insert into public.word_senses(id,user_id,word_id,translation,total_uses)
select '40000000-0000-4000-a005-000000000001',id,'30000000-0000-4000-a005-000000000001','trabalhar',0
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
select ok(not has_function_privilege('anon','public.record_vocabulary_usage_durable(uuid,uuid,jsonb,integer,integer,integer,timestamptz,uuid,integer,jsonb)','execute'),'anon cannot credit usage');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-a005-000000000002',true);
select throws_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now())$$,'42501','word_not_found','other tenant cannot credit word');
select set_config('request.jwt.claim.sub','00000000-0000-4000-a005-000000000001',true);
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now())$$,'known-only credit');
select is((select total_uses from public.words where id='30000000-0000-4000-a005-000000000001'),8,'legacy credits preserved');
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000001',1)$$,'later sense credit');
select is((select total_uses from public.words where id='30000000-0000-4000-a005-000000000001'),8,'later sense does not double word');
select is((select total_uses from public.word_senses where id='40000000-0000-4000-a005-000000000001'),1,'sense credited once');
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000001',1)$$,'retry succeeds');
select is((select total_uses from public.word_senses where id='40000000-0000-4000-a005-000000000001'),1,'retry keeps one sense credit');
reset role;
create function pg_temp.reject_usage() returns trigger language plpgsql as $$begin raise exception 'injected ledger failure'; end$$;
create trigger audit_reject_usage before update on public.word_usage_summaries for each row execute function pg_temp.reject_usage();
set local role authenticated;
select throws_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',2,2,0,now(),'40000000-0000-4000-a005-000000000001',2)$$,'P0001','injected ledger failure','ledger failure rolls back transaction');
select is((select total_uses from public.words where id='30000000-0000-4000-a005-000000000001'),8,'word counter rolled back');
select is((select total_uses from public.word_senses where id='40000000-0000-4000-a005-000000000001'),1,'sense counter rolled back');
select is((select correct_use_count from public.word_usage_summaries where word_id='30000000-0000-4000-a005-000000000001'),1,'ledger unchanged');
reset role;
drop trigger audit_reject_usage on public.word_usage_summaries;
insert into public.messages(id,user_id,conversation_id,role,text)
select '50000000-0000-4000-a005-000000000001',id,'20000000-0000-4000-a005-000000000001','user','work work'
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
insert into public.word_senses(id,user_id,word_id,translation,total_uses)
select '40000000-0000-4000-a005-000000000002',id,'30000000-0000-4000-a005-000000000001','obra',0
from public.users where auth_user_id='00000000-0000-4000-a005-000000000001';
set local role authenticated;
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000001',1,'[{"id":"occ:[\"50000000-0000-4000-a005-000000000001\",\"user\",\"work\",1]","correct":true,"senseId":"40000000-0000-4000-a005-000000000001"}]'::jsonb)$$,'adopts occurrence identity without duplicating previous credit');
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000002',1,'[{"id":"occ:[\"50000000-0000-4000-a005-000000000001\",\"user\",\"work\",2]","correct":true,"senseId":"40000000-0000-4000-a005-000000000002"}]'::jsonb)$$,'a separate occurrence adds a separate sense');
select is((select total_uses from public.words where id='30000000-0000-4000-a005-000000000001'),9,'union includes both selected occurrences');
select is((select total_uses from public.word_senses where id='40000000-0000-4000-a005-000000000002'),1,'second sense credited once');
select lives_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000001',1,'[{"id":"occ:[\"50000000-0000-4000-a005-000000000001\",\"user\",\"work\",1]","correct":true,"senseId":"40000000-0000-4000-a005-000000000001"}]'::jsonb)$$,'retry old occurrence after separate save');
select is((select total_uses from public.words where id='30000000-0000-4000-a005-000000000001'),9,'retry does not count either occurrence twice');
select throws_ok($$select public.record_vocabulary_usage_durable('30000000-0000-4000-a005-000000000001','20000000-0000-4000-a005-000000000001','["work"]',1,1,0,now(),'40000000-0000-4000-a005-000000000001',1,'[{"id":"occ:[\"50000000-0000-4000-a005-000000000099\",\"user\",\"work\",1]","correct":true,"senseId":"40000000-0000-4000-a005-000000000001"}]'::jsonb)$$,'42501','occurrence_scope_mismatch','forged message occurrence rejected');
select * from finish();
rollback;
