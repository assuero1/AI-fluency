-- Preserve the live two-argument RPC and all existing ownership/language checks.
-- No existing conversation/session rows are updated or backfilled.
CREATE OR REPLACE FUNCTION public.create_learning_content_context(p_kind text, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_user public.users%rowtype; v_profile public.language_profiles%rowtype;
  v_parent public.practice_sessions%rowtype;
  v_row jsonb; v_native text; v_version integer; v_expected integer; v_columns text; v_values text; v_vocabulary_model text; v_vocabulary_policy text;
begin
  if p_kind not in ('conversations','practice_sessions') then raise exception 'invalid_content_kind' using errcode='22023'; end if;
  -- This hint belongs to creation, never to an UPDATE or compatibility follow-up.
  if p_fields ? '_vocabulary_model' then
    if p_kind <> 'conversations' or p_fields->'_vocabulary_model' is distinct from '"surface-v1"'::jsonb then
      raise exception 'invalid_vocabulary_model' using errcode='22023';
    end if;
    v_vocabulary_model := 'surface-v1';
  end if;
  p_fields := p_fields - '_vocabulary_model';
  if p_fields ? '_vocabulary_policy' then
    if p_kind <> 'conversations' or p_fields->'_vocabulary_policy' is distinct from '"word-count-new-only-v1"'::jsonb
      or v_vocabulary_model is distinct from 'surface-v1' then
      raise exception 'invalid_vocabulary_policy' using errcode='22023';
    end if;
    v_vocabulary_policy := 'word-count-new-only-v1';
  end if;
  p_fields := p_fields - '_vocabulary_policy';
  select * into v_user from public.users where id=public.current_user_id() for update;
  if not found or v_user.id is distinct from (p_fields->>'user_id')::uuid then raise exception 'content_forbidden' using errcode='42501'; end if;
  select * into v_profile from public.language_profiles where id=(p_fields->>'language_profile_id')::uuid and user_id=v_user.id;
  if not found then raise exception 'content_forbidden' using errcode='42501'; end if;
  -- A conversation and its associated practice are created in one transaction.
  -- The compatibility follow-up returns that original snapshot even if the
  -- preference changes before the client's second call.
  if p_kind='practice_sessions' and p_fields->>'type'='conversation' and nullif(p_fields->>'conversation_id','') is not null then
    select to_jsonb(ps.*) into v_row from public.practice_sessions ps
      where ps.conversation_id=(p_fields->>'conversation_id')::uuid and ps.user_id=v_user.id and ps.language_profile_id=v_profile.id and ps.type='conversation';
    if found then return v_row; end if;
  end if;
  v_version := coalesce((p_fields->>'content_contract_version')::integer,1);
  if v_version not in (1,2) then raise exception 'invalid_content_contract' using errcode='22023'; end if;
  v_native := case when v_version=1 then 'pt-BR' else v_user.native_language_code end;
  if p_kind='practice_sessions' and nullif(p_fields->>'parent_session_id','') is not null then
    select * into v_parent from public.practice_sessions where id=(p_fields->>'parent_session_id')::uuid
      and user_id=v_user.id and language_profile_id=v_profile.id and type='flashcards' and status='completed';
    if not found then raise exception 'content_forbidden' using errcode='42501'; end if;
    if v_version=1 and v_parent.native_language_code<>'pt-BR' then raise exception 'client_update_required' using errcode='40001'; end if;
    v_native := v_parent.native_language_code;
    v_version := v_parent.content_contract_version;
  end if;
  if v_version=2 then
    if v_native<>'pt-BR' and not v_user.native_language_expansion_enabled then raise exception 'native_language_unavailable' using errcode='42501'; end if;
    v_expected := (p_fields->>'expected_language_settings_version')::integer;
    if v_expected is null or v_expected<>v_user.language_settings_version then raise exception 'language_settings_conflict' using errcode='40001'; end if;
  end if;
  p_fields := (p_fields - 'expected_language_settings_version') || jsonb_build_object('id',gen_random_uuid(),
    'native_language_code',v_native,'target_language_code',v_profile.language_code,'content_contract_version',v_version);
  if p_kind='conversations' then
    select to_jsonb(c.*) into v_row from public.conversations c where c.user_id=v_user.id and c.language_profile_id=v_profile.id and c.status='active'
      order by c.started_at desc nulls last,c.id limit 1;
    if found then
      if v_version=1 and v_row->>'native_language_code'<>'pt-BR' then raise exception 'client_update_required' using errcode='40001'; end if;
      return v_row;
    end if;
  end if;
  if p_kind='practice_sessions' then
    if v_version=1 and exists(select 1 from public.practice_sessions where user_id=v_user.id and language_profile_id=v_profile.id
      and type=p_fields->>'type' and status in ('active','preparing') and native_language_code<>'pt-BR') then
      raise exception 'client_update_required' using errcode='40001'; end if;

  end if;
  -- Insert only supplied columns so defaults for unrelated existing columns
  -- remain intact. Table names are allowlisted; identifiers are quoted.
  select string_agg(format('%I',key),',' order by key),
    string_agg(format('(jsonb_populate_record(null::public.%I,$1)).%I',p_kind,key),',' order by key)
    into v_columns,v_values from jsonb_object_keys(p_fields) key;
  execute format('insert into public.%I(%s) select %s returning to_jsonb(%I.*)',p_kind,v_columns,v_values,p_kind)
    into v_row using p_fields;
  if p_kind='conversations' then
    insert into public.practice_sessions("Name",user_id,language_profile_id,conversation_id,type,focus,configuration_json,created_at,native_language_code,target_language_code,content_contract_version)
      values(v_row->>'Name',v_user.id,v_profile.id,(v_row->>'id')::uuid,'conversation',v_row->>'Name',
        jsonb_build_object('interactionMode',v_row->>'interaction_mode','targetUserMessageCount',coalesce((v_row->>'target_user_message_count')::integer,0),
          'huntWordCount',jsonb_array_length(coalesce(nullif(v_row->>'hunt_words','')::jsonb,'[]'::jsonb)))
        || case when v_vocabulary_model='surface-v1' then jsonb_build_object('vocabularyModel','surface-v1') else '{}'::jsonb end
        || case when v_vocabulary_policy='word-count-new-only-v1' then jsonb_build_object('vocabularyPolicy','word-count-new-only-v1') else '{}'::jsonb end,
        coalesce((v_row->>'started_at')::timestamptz,clock_timestamp()),v_native,v_profile.language_code,v_version);
  end if;
  return v_row;
end;
$function$;
