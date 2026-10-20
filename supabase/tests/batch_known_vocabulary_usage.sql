-- Transactional integration test. Every identity and credit rolls back.
begin;
insert into auth.users (id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-4000-a012-000000000001','batch12-owner@example.invalid','x',now(),'{}',now(),now()),
       ('00000000-0000-4000-a012-000000000002','batch12-other@example.invalid','x',now(),'{}',now(),now());
insert into public.language_profiles(id,user_id,language_code,language_name,level)
select '10000000-0000-4000-a012-000000000001',id,'en','English','Intermediário (B1)'
from public.users where auth_user_id='00000000-0000-4000-a012-000000000001';
insert into public.conversations(id,user_id,language_profile_id,status,started_at)
select '20000000-0000-4000-a012-000000000001',id,'10000000-0000-4000-a012-000000000001','active',now()
from public.users where auth_user_id='00000000-0000-4000-a012-000000000001';
insert into public.messages(id,user_id,conversation_id,role,text)
select '50000000-0000-4000-a012-000000000001',id,'20000000-0000-4000-a012-000000000001','user','bank bank milk bank'
from public.users where auth_user_id='00000000-0000-4000-a012-000000000001';
insert into public.words(id,user_id,language_profile_id,lemma,total_uses,forms_json,review_due_at)
select w.id::uuid,u.id,'10000000-0000-4000-a012-000000000001',w.lemma,w.uses,'[]','2026-12-01T10:00:00Z'
from public.users u cross join (values ('30000000-0000-4000-a012-000000000001','bank',7),('30000000-0000-4000-a012-000000000002','milk',3)) as w(id,lemma,uses)
where u.auth_user_id='00000000-0000-4000-a012-000000000001';
insert into public.word_senses(id,user_id,word_id,translation,total_uses)
select '40000000-0000-4000-a012-000000000001',id,'30000000-0000-4000-a012-000000000001','banco',5
from public.users where auth_user_id='00000000-0000-4000-a012-000000000001';
do $$ begin
  if has_function_privilege('anon','public.record_known_vocabulary_usage_batch(uuid,jsonb)','execute') then raise exception 'anon has execute'; end if;
  if (select prosecdef from pg_proc where oid='public.record_known_vocabulary_usage_batch(uuid,jsonb)'::regprocedure) then raise exception 'unexpected definer'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-a012-000000000001',true);
do $$
declare
  v_batch jsonb := '[]'; v_item jsonb; v_occ jsonb; v_word uuid; v_expected int; v_rows jsonb; v_bad jsonb;
  v_message text := '50000000-0000-4000-a012-000000000001';
  v_conversation uuid := '20000000-0000-4000-a012-000000000001';
begin
  for n in 1..2 loop
    v_word := ('30000000-0000-4000-a012-00000000000' || n)::uuid;
    v_occ := jsonb_build_array(jsonb_build_object('id','occ:' || ('["' || v_message || '","user","' || case when n=1 then 'bank' else 'milk' end || '",1]'), 'correct', true));
    if n=1 then v_occ := v_occ || jsonb_build_array(jsonb_build_object('id','occ:["' || v_message || '","user","bank",2]','correct',true)); end if;
    v_item := jsonb_build_object('wordId',v_word,'forms',jsonb_build_array(case when n=1 then 'bank' else 'milk' end),
      'observedCount',case when n=1 then 2 else 1 end,'correctUseCount',case when n=1 then 2 else 1 end,'correctionCount',0,
      'usedAt','2026-10-20T10:00:00Z','firstUsedAt','2026-10-20T09:00:00Z','occurrences',v_occ);
    v_batch := v_batch || jsonb_build_array(v_item);
  end loop;
  v_rows := public.record_known_vocabulary_usage_batch(v_conversation,v_batch);
  if jsonb_array_length(v_rows)<>2 then raise exception 'missing batch results'; end if;
  perform public.record_known_vocabulary_usage_batch(v_conversation,v_batch);
  if (select total_uses from public.words where id='30000000-0000-4000-a012-000000000001')<>9 then raise exception 'double bank credit'; end if;
  if (select total_uses from public.words where id='30000000-0000-4000-a012-000000000002')<>4 then raise exception 'double milk credit'; end if;
  if (select total_uses from public.word_senses where id='40000000-0000-4000-a012-000000000001')<>5 then raise exception 'sense changed'; end if;
  if exists (select 1 from public.words where language_profile_id='10000000-0000-4000-a012-000000000001' and review_due_at<>'2026-12-01T10:00:00Z'::timestamptz) then raise exception 'review schedule changed'; end if;
  if exists (select 1 from public.word_usage_summaries where conversation_id=v_conversation and (first_used_at<>'2026-10-20T09:00:00Z'::timestamptz or last_used_at<>'2026-10-20T10:00:00Z'::timestamptz)) then raise exception 'date bounds lost'; end if;
  if public.record_known_vocabulary_usage_batch(v_conversation,'[]')<>'[]'::jsonb then raise exception 'empty batch'; end if;
  begin
    perform public.record_known_vocabulary_usage_batch(v_conversation,jsonb_build_array(v_batch->0,v_batch->0));
    raise exception 'duplicate accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_known_vocabulary_usage_batch(v_conversation,'{}'); raise exception 'object accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_known_vocabulary_usage_batch(v_conversation,jsonb_build_array((v_batch->0)||'{"senseId":"40000000-0000-4000-a012-000000000001"}'));
    raise exception 'sense input accepted';
  exception when invalid_parameter_value then null; end;
  -- Earlier valid credits in one batch must roll back if a later word fails.
  v_bad := jsonb_set(v_batch,'{0,occurrences}',(v_batch->0->'occurrences') || jsonb_build_array(jsonb_build_object('id','occ:["' || v_message || '","user","bank",3]','correct',true)));
  v_bad := jsonb_set(v_bad,'{1,wordId}','"90000000-0000-4000-a012-000000000099"');
  begin
    perform public.record_known_vocabulary_usage_batch(v_conversation,v_bad); raise exception 'unknown word accepted';
  exception when insufficient_privilege then null; end;
  if (select total_uses from public.words where id='30000000-0000-4000-a012-000000000001')<>9 then raise exception 'partial batch committed'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-a012-000000000002',true);
  begin
    perform public.record_known_vocabulary_usage_batch(v_conversation,v_batch); raise exception 'foreign conversation accepted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'batch_known_vocabulary_usage: PASS (transaction rolled back)' as result;
