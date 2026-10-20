-- Requires temporary fixtures from native_language_context.sql; enclosing rollback.
do $$
declare v_user uuid := current_setting('talkito.qa.user')::uuid; v_profile uuid; v_word uuid; v_sense uuid; v_second uuid;
begin
  select active_language_id into v_profile from public.users where id=v_user;
  insert into public.words(user_id,language_profile_id,lemma,display_text,translation,translation_locale,review_interval_days)
    values(v_user,v_profile,'bank','bank','banco financeiro','pt-BR',12) returning id into v_word;
  insert into public.word_senses(user_id,word_id,translation,translation_locale,sense_key,example_sentence,review_interval_days,is_primary,sense_order)
    values(v_user,v_word,'banco financeiro','pt-BR','qa-bank-money','I deposited money at the bank.',12,true,1) returning id into v_sense;
  insert into public.word_senses(user_id,word_id,translation,translation_locale,sense_key,example_sentence,review_interval_days,is_primary,sense_order)
    values(v_user,v_word,'margem do rio','pt-BR','qa-bank-river','We sat on the river bank.',6,false,2) returning id into v_second;
  perform set_config('talkito.qa.sense',v_sense::text,true);
  perform set_config('talkito.qa.second_sense',v_second::text,true);
  perform set_config('talkito.qa.profile',v_profile::text,true);
end $$;
set local role authenticated;
do $$
declare v_user uuid := current_setting('talkito.qa.user')::uuid;
  v_sense uuid := current_setting('talkito.qa.sense')::uuid;
  v_profile uuid := current_setting('talkito.qa.profile')::uuid;
  v_hash text; v_result jsonb; v_count integer;
begin
  if cardinality(public.get_pending_word_localizations(v_profile,'pt-BR',5))<>0 then raise exception 'PT originals require localization'; end if;
  if cardinality(public.get_pending_word_localizations(v_profile,'es',5))<>1 then raise exception 'Pending search recovery omitted owned word'; end if;
  -- Hash calculated by the server-side privileged RPC, not mutable client state.
  v_hash := '4e8b5589391841f60c55854673ebb88bec6cd764ec2ff95f0b52f35df4a23694';
  v_result := public.save_sense_localization(v_user,v_profile,v_sense,'es','banco financiero',v_hash);
  if v_result->>'translation'<>'banco financiero' then raise exception 'Wrong localized gloss'; end if;
  if cardinality(public.get_pending_word_localizations(v_profile,'es',5))<>0 then raise exception 'Ready primary still pending'; end if;
  perform public.save_sense_localization(v_user,v_profile,v_sense,'en','financial bank',v_hash);
  v_result := public.save_sense_localization(v_user,v_profile,v_sense,'es','overwritten concurrently',v_hash);
  if v_result->>'translation'<>'banco financiero' then raise exception 'Same-source concurrent gloss overwritten'; end if;
  perform public.save_sense_localization(v_user,v_profile,current_setting('talkito.qa.second_sense')::uuid,'es','orilla del río','039372a1e9e8f1809f6ed61095e718695db68b9d9f46650bc22c387ad0df3456');
  select count(*) into v_count from public.word_senses where id=v_sense and sense_key='qa-bank-money' and review_interval_days=12 and translation='banco financeiro';
  if v_count<>1 then raise exception 'Localization modified identity or SRS'; end if;
  begin
    perform public.save_sense_localization(current_setting('talkito.qa.other')::uuid,v_profile,v_sense,'es','attack',v_hash);
    raise exception 'Cross-account localization accepted';
  exception when insufficient_privilege then null; end;
  update public.word_senses set translation='instituição financeira' where id=v_sense;
  if cardinality(public.get_pending_word_localizations(v_profile,'es',5))<>1 then raise exception 'Stale search gloss not queued again'; end if;
  begin
    perform public.save_sense_localization(v_user,v_profile,v_sense,'es','stale',v_hash);
    raise exception 'Stale source accepted';
  exception when serialization_failure then null; end;
  delete from public.word_senses where id=v_sense;
  select count(*) into v_count from public.word_sense_localizations where sense_id=v_sense;
  if v_count<>0 then raise exception 'Cascade left localized gloss'; end if;
end $$;
reset role;
select 'sense_localizations_passed' as result;
