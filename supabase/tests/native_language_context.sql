-- Run after 0026 in an enclosing transaction; all fixtures roll back.
do $$
declare v_auth uuid := gen_random_uuid(); v_other uuid := gen_random_uuid(); v_user uuid; v_other_user uuid;
begin
  insert into auth.users(id,email) values(v_auth, 'native-language-' || v_auth || '@qa.invalid'), (v_other, 'native-language-' || v_other || '@qa.invalid');
  select id into v_user from public.users where auth_user_id=v_auth;
  select id into v_other_user from public.users where auth_user_id=v_other;
  if v_user is null or v_other_user is null then raise exception 'QA fixture trigger missing'; end if;
  update public.users set native_language_expansion_enabled=true where id=v_user;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_auth,'role','authenticated')::text,true);
  perform set_config('talkito.qa.user',v_user::text,true);
  perform set_config('talkito.qa.other',v_other_user::text,true);
end $$;
set local role authenticated;
do $$
declare v_user uuid := current_setting('talkito.qa.user')::uuid; v_result jsonb; v_count integer;
begin
  select count(*) into v_count from public.users where id=current_setting('talkito.qa.other')::uuid;
  if v_count <> 0 then raise exception 'RLS exposed another account'; end if;
  begin
    update public.users set native_language_expansion_enabled=false where id=v_user;
    raise exception 'Client changed capability';
  exception when insufficient_privilege then null; end;
  begin
    update public.users set native_language_code='es' where id=v_user;
    raise exception 'Client bypassed versioned preference RPC';
  exception when insufficient_privilege then null; end;
  v_result := public.set_native_language(v_user,'pt-BR',1);
  if v_result->>'languageSettingsVersion' <> '1' then raise exception 'No-op changed version'; end if;
  v_result := public.set_native_language(v_user,'es',1);
  if v_result->>'nativeLanguageCode' <> 'es' or v_result->>'languageSettingsVersion' <> '2' then raise exception 'Preference/version not atomic'; end if;
  begin
    perform public.set_native_language(v_user,'en',1);
    raise exception 'Stale update accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.set_native_language(v_user,'fr',2);
    raise exception 'Invalid language accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.set_native_language(current_setting('talkito.qa.other')::uuid,'en',1);
    raise exception 'Cross-account mutation accepted';
  exception when insufficient_privilege then null; end;
  v_result := public.save_onboarding_language_context(v_user,'{"language_code":"ja","level":"Iniciante"}'::jsonb,null,null);
  if v_result->'user'->>'native_language_code' <> 'es' then raise exception 'Legacy request reset preference'; end if;
  select count(*) into v_count from public.app_events where user_id=v_user and event_name='language_profile_created';
  if v_count<>1 then raise exception 'Atomic onboarding lost profile-created event'; end if;
  perform public.save_onboarding_language_context(v_user,'{"language_code":"ja","level":"Avançado"}'::jsonb,null,null);
  select count(*) into v_count from public.app_events where user_id=v_user and event_name in ('language_profile_activated','language_level_updated');
  if v_count<>2 then raise exception 'Atomic onboarding lost activation/level events'; end if;
  perform public.save_onboarding_language_context(v_user,'{"language_code":"ja","level":"Iniciante"}'::jsonb,null,null);

  begin
    perform public.save_onboarding_language_context(v_user,'{"language_code":"en","level":"invalid"}'::jsonb,'en',2);
    raise exception 'Invalid onboarding accepted';
  exception when invalid_parameter_value or check_violation then null; end;
  select count(*) into v_count from public.users where id=v_user and native_language_code='es' and language_settings_version=2;
  if v_count<>1 then raise exception 'Onboarding partially committed'; end if;
end $$;
reset role;
select 'native_language_context_passed' as result;
set local role authenticated;
do $$
declare v_user uuid := current_setting('talkito.qa.user')::uuid; v_profile uuid; v_session jsonb;
begin
  select active_language_id into v_profile from public.users where id=v_user;
  v_session := public.create_learning_content_context('practice_sessions',jsonb_build_object('user_id',v_user,'language_profile_id',v_profile,
    'type','new_words','status','preparing','content_contract_version',2,'expected_language_settings_version',2));
  if v_session->>'native_language_code'<>'es' or v_session->>'target_language_code'<>'ja' then raise exception 'Wrong creation snapshot'; end if;
  perform public.set_native_language(v_user,'en',2);
  select to_jsonb(ps.*) into v_session from public.practice_sessions ps where id=(v_session->>'id')::uuid;
  if v_session->>'native_language_code'<>'es' then raise exception 'Preference change rewrote session'; end if;
  begin
    update public.practice_sessions set native_language_code='en' where id=(v_session->>'id')::uuid;
    raise exception 'Session snapshot mutable';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.create_learning_content_context('practice_sessions',jsonb_build_object('user_id',v_user,'language_profile_id',v_profile,
      'type','new_words','status','preparing','content_contract_version',2,'expected_language_settings_version',2));
    raise exception 'Stale creation accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.create_learning_content_context('practice_sessions',jsonb_build_object('user_id',v_user,'language_profile_id',v_profile,
      'type','new_words','status','preparing','content_contract_version',1));
    raise exception 'Legacy incompatible creation accepted';
  exception when serialization_failure then null; end;
end $$;
reset role;
select 'immutable_session_context_passed' as result;

set local role authenticated;
do $$
declare v_user uuid := current_setting('talkito.qa.user')::uuid; v_profile uuid; v_conversation jsonb; v_practice jsonb; v_count integer;
begin
  select active_language_id into v_profile from public.users where id=v_user;
  v_conversation := public.create_learning_content_context('conversations',jsonb_build_object('user_id',v_user,'language_profile_id',v_profile,
    'Name','Atomic conversation','mode','free_conversation','status','active','content_contract_version',2,'expected_language_settings_version',3));
  select count(*) into v_count from public.practice_sessions where conversation_id=(v_conversation->>'id')::uuid;
  if v_count<>1 then raise exception 'Conversation practice not created atomically'; end if;
  perform public.set_native_language(v_user,'pt-BR',3);
  v_practice := public.create_learning_content_context('practice_sessions',jsonb_build_object('user_id',v_user,'language_profile_id',v_profile,
    'conversation_id',v_conversation->>'id','type','conversation','content_contract_version',2,'expected_language_settings_version',3));
  if v_practice->>'native_language_code'<>'en' then raise exception 'Practice follow-up lost original snapshot'; end if;
  select count(*) into v_count from public.practice_sessions where conversation_id=(v_conversation->>'id')::uuid;
  if v_count<>1 then raise exception 'Follow-up duplicated conversation practice'; end if;
end $$;
reset role;
select 'atomic_conversation_context_passed' as result;
