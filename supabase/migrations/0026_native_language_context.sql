begin;
alter table public.topics add column if not exists native_language_code text not null default 'pt-BR' check (native_language_code in ('pt-BR','es','en'));
alter table public.users
  add column if not exists native_language_expansion_enabled boolean not null default false,
  add column if not exists native_language_code text not null default 'pt-BR' check (native_language_code in ('pt-BR','es','en')),
  add column if not exists language_settings_version integer not null default 1 check (language_settings_version > 0);
alter table public.conversations
  add column if not exists native_language_code text not null default 'pt-BR' check (native_language_code in ('pt-BR','es','en')),
  add column if not exists content_contract_version integer not null default 1 check (content_contract_version in (1,2)),
  add column if not exists target_language_code text check (target_language_code in ('en','es','fr','it','ja','zh','hi'));
alter table public.practice_sessions
  add column if not exists native_language_code text not null default 'pt-BR' check (native_language_code in ('pt-BR','es','en')),
  add column if not exists content_contract_version integer not null default 1 check (content_contract_version in (1,2)),
  add column if not exists target_language_code text check (target_language_code in ('en','es','fr','it','ja','zh','hi'));
alter table public.words add column if not exists translation_locale text not null default 'pt-BR' check (translation_locale in ('pt-BR','es','en'));
alter table public.word_senses add column if not exists translation_locale text not null default 'pt-BR' check (translation_locale in ('pt-BR','es','en'));

alter table public.daily_feedbacks
  add column if not exists native_language_code text not null default 'pt-BR' check (native_language_code in ('pt-BR','es','en')),
  add column if not exists content_language_snapshots jsonb not null default '{}'::jsonb check (jsonb_typeof(content_language_snapshots)='object');

create or replace function public.set_native_language(p_user_id uuid, p_native_language_code text, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_user public.users%rowtype;
begin
  if p_user_id is distinct from public.current_user_id() then
    raise exception 'language_settings_forbidden' using errcode = '42501';
  end if;
  if p_native_language_code is null or p_native_language_code not in ('pt-BR','es','en')
     or p_expected_version is null or p_expected_version < 1 then
    raise exception 'invalid_native_language' using errcode = '22023';
  end if;
  select * into v_user from public.users where id = p_user_id for update;
  if not found then raise exception 'language_settings_forbidden' using errcode = '42501'; end if;
  if p_native_language_code <> 'pt-BR' and not v_user.native_language_expansion_enabled then
    raise exception 'native_language_unavailable' using errcode = '42501';
  end if;
  if v_user.language_settings_version <> p_expected_version then
    raise exception 'language_settings_conflict' using errcode = '40001';
  end if;
  if v_user.native_language_code <> p_native_language_code then
    update public.users set native_language_code = p_native_language_code,
      language_settings_version = language_settings_version + 1 where id = p_user_id returning * into v_user;
  end if;
  return jsonb_build_object('nativeLanguageCode', v_user.native_language_code, 'languageSettingsVersion', v_user.language_settings_version);
end;
$$;
revoke all on function public.set_native_language(uuid,text,integer) from public, anon;
grant execute on function public.set_native_language(uuid,text,integer) to authenticated;

-- Account and target activation share the same lock/transaction. Omitted native
-- preference preserves the stored value, including requests from old clients.
create or replace function public.save_onboarding_language_context(
  p_user_id uuid, p_fields jsonb, p_native_language_code text default null, p_expected_version integer default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_user public.users%rowtype; v_profile public.language_profiles%rowtype;
  v_target text := lower(coalesce(p_fields->>'language_code', 'en'));
  v_previous_level text; v_created boolean := false;
begin
  if p_user_id is distinct from public.current_user_id() then
    raise exception 'language_settings_forbidden' using errcode = '42501';
  end if;
  select * into v_user from public.users where id = p_user_id for update;
  if not found then raise exception 'language_settings_forbidden' using errcode = '42501'; end if;
  if v_target not in ('en','es','fr','it','ja','zh','hi') then raise exception 'invalid_target_language' using errcode = '22023'; end if;
  if p_native_language_code is not null then
    perform public.set_native_language(p_user_id, p_native_language_code, p_expected_version);
    select * into v_user from public.users where id = p_user_id;
  end if;
  select * into v_profile from public.language_profiles where user_id = p_user_id and lower(language_code) = v_target order by created_at limit 1 for update;
  if not found then
    v_created := true;
    if v_target = v_user.native_language_code then raise exception 'same_native_and_target' using errcode = '22023'; end if;
    insert into public.language_profiles (user_id, language_code, language_name, level, learning_goal, correction_style,
      audio_enabled, transcript_enabled, calendar_memory_enabled, weekly_conversation_goal, weekly_word_goal, created_at, updated_at)
    values (p_user_id, v_target, coalesce(p_fields->>'language_name', 'Inglês'),
      coalesce(p_fields->>'level','Iniciante'), coalesce(p_fields->>'learning_goal','Falar com mais naturalidade em situações reais.'),
      coalesce(p_fields->>'correction_style','Corrigir sempre'), coalesce((p_fields->>'audio_enabled')::boolean,true),
      coalesce((p_fields->>'transcript_enabled')::boolean,true), coalesce((p_fields->>'calendar_memory_enabled')::boolean,true),
      coalesce((p_fields->>'weekly_conversation_goal')::integer,7), coalesce((p_fields->>'weekly_word_goal')::integer,500), now(), now())
    returning * into v_profile;
  elsif p_fields->>'level' is not null then
    v_previous_level := v_profile.level;
    update public.language_profiles set level = p_fields->>'level', updated_at = now() where id = v_profile.id returning * into v_profile;
  end if;
  insert into public.app_events(user_id,event_name,payload)
    values(p_user_id,case when v_created then 'language_profile_created' else 'language_profile_activated' end,
      jsonb_build_object('language_code',v_profile.language_code,'language_name',v_profile.language_name,'level',v_profile.level,'correction_style',v_profile.correction_style));
  if not v_created and v_previous_level is not null and v_previous_level is distinct from v_profile.level then
    insert into public.app_events(user_id,event_name,payload)
      values(p_user_id,'language_level_updated',jsonb_build_object('language_code',v_profile.language_code,'previous_level',v_previous_level,'level',v_profile.level));
  end if;
  update public.users set "Name" = coalesce(nullif(left(btrim(p_fields->>'name'),80),''), "Name"),
    timezone = coalesce(p_fields->>'timezone',timezone,'America/Sao_Paulo'), active_language_id = v_profile.id
    where id = p_user_id returning * into v_user;
  return jsonb_build_object('user', to_jsonb(v_user), 'profile', to_jsonb(v_profile));
end;
$$;
revoke all on function public.save_onboarding_language_context(uuid,jsonb,text,integer) from public, anon;
grant execute on function public.save_onboarding_language_context(uuid,jsonb,text,integer) to authenticated;

-- Creation locks the same account row as the preference mutation. No request
-- can capture the preference and then insert using a different current version.
create or replace function public.create_learning_content_context(p_kind text,p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_user public.users%rowtype; v_profile public.language_profiles%rowtype;
  v_parent public.practice_sessions%rowtype;
  v_row jsonb; v_native text; v_version integer; v_expected integer; v_columns text; v_values text;
begin
  if p_kind not in ('conversations','practice_sessions') then raise exception 'invalid_content_kind' using errcode='22023'; end if;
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
          'huntWordCount',jsonb_array_length(coalesce(nullif(v_row->>'hunt_words','')::jsonb,'[]'::jsonb))),
        coalesce((v_row->>'started_at')::timestamptz,clock_timestamp()),v_native,v_profile.language_code,v_version);
  end if;
  return v_row;
end;
$$;
revoke all on function public.create_learning_content_context(text,jsonb) from public,anon;
grant execute on function public.create_learning_content_context(text,jsonb) to authenticated;

create or replace function public.preserve_learning_language_snapshot()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if new.native_language_code is distinct from old.native_language_code or new.target_language_code is distinct from old.target_language_code
    or new.content_contract_version is distinct from old.content_contract_version then
    raise exception 'immutable_language_snapshot' using errcode='22023'; end if;
  return new;
end;
$$;
drop trigger if exists preserve_language_snapshot on public.conversations;
create trigger preserve_language_snapshot before update on public.conversations for each row execute function public.preserve_learning_language_snapshot();
drop trigger if exists preserve_language_snapshot on public.practice_sessions;
create trigger preserve_language_snapshot before update on public.practice_sessions for each row execute function public.preserve_learning_language_snapshot();
create or replace function public.protect_native_language_capability()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if current_user in ('authenticated','anon') and (new.native_language_expansion_enabled is distinct from old.native_language_expansion_enabled
    or new.native_language_code is distinct from old.native_language_code
    or new.language_settings_version is distinct from old.language_settings_version) then
    raise exception 'capability_forbidden' using errcode='42501'; end if;
  return new;
end;
$$;
drop trigger if exists protect_native_language_capability on public.users;
create trigger protect_native_language_capability before update on public.users for each row execute function public.protect_native_language_capability();
-- Version-2 snapshots can only be captured by the owner-locking RPC.
-- Legacy clients retain direct Portuguese inserts, guarded against an active
-- incompatible session in the same profile/type.
create or replace function public.guard_learning_snapshot_insert()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if current_user in ('authenticated','anon') then
    if new.content_contract_version<>1 or new.native_language_code<>'pt-BR' then
      raise exception 'content_creation_rpc_required' using errcode='42501';
    end if;
    if tg_table_name='practice_sessions' then
      if exists(select 1 from public.practice_sessions ps where ps.user_id=new.user_id and ps.language_profile_id=new.language_profile_id
        and ps.type=new.type and ps.status in ('active','preparing') and ps.native_language_code<>'pt-BR') then
        raise exception 'client_update_required' using errcode='40001';
      end if;
    elsif exists(select 1 from public.conversations c where c.user_id=new.user_id and c.language_profile_id=new.language_profile_id
      and c.status='active' and c.native_language_code<>'pt-BR') then
      raise exception 'client_update_required' using errcode='40001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_language_snapshot_insert on public.conversations;
create trigger guard_language_snapshot_insert before insert on public.conversations for each row execute function public.guard_learning_snapshot_insert();
drop trigger if exists guard_language_snapshot_insert on public.practice_sessions;
create trigger guard_language_snapshot_insert before insert on public.practice_sessions for each row execute function public.guard_learning_snapshot_insert();
commit;
