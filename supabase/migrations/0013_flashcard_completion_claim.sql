-- Flashcard mutation boundary. The bearer supplies only opaque operation IDs;
-- PostgreSQL derives completion results and every persistent effect from rows
-- owned by the authenticated learner.
-- Shared declarative ruleset: flashcards-v3.

create unique index if not exists practice_sessions_one_live_flashcard_idx
  on public.practice_sessions (user_id, language_profile_id, type)
  where type = 'flashcards' and status in ('preparing', 'active');

create table if not exists public.flashcard_session_operations (
  session_id uuid primary key references public.practice_sessions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  operation_id text not null check (length(operation_id) between 8 and 128),
  operation_kind text not null check (operation_kind in ('attempt', 'undo', 'abandon')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint flashcard_session_operations_owner_fkey
    foreign key (session_id, user_id, language_profile_id)
    references public.practice_sessions (id, user_id, language_profile_id)
    on delete cascade
);
alter table public.flashcard_session_operations enable row level security;
revoke all on table public.flashcard_session_operations from public, anon, authenticated;

create table if not exists public.flashcard_completion_effects (
  session_id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  completion_id text not null check (length(completion_id) between 8 and 128),
  result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 65536),
  state text not null default 'effects_pending' check (state in ('effects_pending', 'effects_completed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, completion_id),
  constraint flashcard_completion_effects_session_owner_fkey
    foreign key (session_id, user_id, language_profile_id)
    references public.practice_sessions (id, user_id, language_profile_id)
    on delete cascade
);
create index if not exists flashcard_completion_effects_user_profile_idx
  on public.flashcard_completion_effects (user_id, language_profile_id);
alter table public.flashcard_completion_effects enable row level security;
revoke all on table public.flashcard_completion_effects from public, anon, authenticated;

create table if not exists public.flashcard_test_faults (
  session_id uuid not null references public.practice_sessions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  stage text not null check(stage in ('after_reviews','after_effects','hold_attempt','hold_undo','hold_complete','new_words_after_insert','new_words_after_review')),
  primary key(session_id,stage)
);
alter table public.flashcard_test_faults enable row level security;
revoke all on table public.flashcard_test_faults from public, anon, authenticated;

-- Attempts are authoritative state. Authenticated callers may read their rows,
-- but inserts/updates/deletes go through the locked RPCs below.
revoke insert, update, delete on table public.flashcard_attempts from authenticated;

-- Task 8 also stores sentence judgments in flashcard_attempts. These narrow
-- compatibility RPCs keep that flow working after direct DML is removed while
-- deriving tenant/session/card ownership and order inside PostgreSQL.
create or replace function public.record_new_words_attempt_durable(p_fields jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_user_id uuid:=public.current_user_id(); v_session public.practice_sessions%rowtype;
  v_card public.flashcards%rowtype; v_attempt public.flashcard_attempts%rowtype; v_session_id uuid;
  v_client_id text:=p_fields->>'client_attempt_id'; v_card_id uuid; v_status text; v_judgment jsonb;
begin
  begin v_session_id:=(p_fields->>'practice_session_id')::uuid; v_card_id:=(p_fields->>'flashcard_id')::uuid;
  exception when invalid_text_representation then return jsonb_build_object('status','not_found'); end;
  select * into v_session from public.practice_sessions where id=v_session_id and user_id=v_user_id
    and type='new_words' and status='active' for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select * into v_attempt from public.flashcard_attempts where practice_session_id=v_session.id and client_attempt_id=v_client_id;
  if found then
    if v_attempt.flashcard_id<>v_card_id then return jsonb_build_object('status','conflict'); end if;
    v_status:='existing';
    select * into v_card from public.flashcards where id=v_attempt.flashcard_id and practice_session_id=v_session.id and user_id=v_user_id;
  else
    v_status:='recorded';
    select * into v_card from public.flashcards where id=v_card_id and practice_session_id=v_session.id and user_id=v_user_id;
    if not found or exists(select 1 from public.flashcards c where c.practice_session_id=v_session.id
      and not exists(select 1 from public.flashcard_attempts a where a.practice_session_id=v_session.id and a.flashcard_id=c.id and a.undone_at is null)
      and (c.initial_position<v_card.initial_position or (c.initial_position=v_card.initial_position and c.id<v_card.id))) then
      return jsonb_build_object('status','conflict');
    end if;
    insert into public.flashcard_attempts(user_id,practice_session_id,flashcard_id,word_id,sense_id,presentation_number,client_attempt_id,
      user_answer,normalized_answer,match_result,suggested_rating,final_rating,was_correct,response_time_ms,used_speech,audio_replay_count,
      used_slow_audio,answered_after_audio_replay,audio_failed,judgment_json,review_applied,created_at)
    values(v_user_id,v_session.id,v_card.id,v_card.target_word_id,v_card.target_sense_id,1,v_client_id,
      left(coalesce(p_fields->>'user_answer',''),300),left(coalesce(p_fields->>'normalized_answer',''),300),p_fields->>'match_result',
      p_fields->>'suggested_rating',p_fields->>'final_rating',coalesce((p_fields->>'was_correct')::boolean,false),
      least(300000,greatest(0,coalesce((p_fields->>'response_time_ms')::numeric,0))),coalesce((p_fields->>'used_speech')::boolean,false),
      least(30,greatest(0,coalesce((p_fields->>'audio_replay_count')::integer,0))),coalesce((p_fields->>'used_slow_audio')::boolean,false),
      coalesce((p_fields->>'answered_after_audio_replay')::boolean,false),coalesce((p_fields->>'audio_failed')::boolean,false),
      p_fields->'judgment_json',false,clock_timestamp()) returning * into v_attempt;
    if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
       and exists(select 1 from public.flashcard_test_faults where session_id=v_session.id and user_id=v_user_id and stage='new_words_after_insert') then
      raise exception 'flashcard_test_fault_new_words_after_insert' using errcode='P0001';
    end if;
  end if;

  -- Existing rows from the pre-atomic implementation are recovered here.
  -- The session row serializes concurrent callers; review marker and event are
  -- committed with the attempt, so no caller observes a partially applied result.
  if not coalesce(v_attempt.review_applied,false) then
    perform public.flashcard_apply_attempt_review(v_attempt.id);
  end if;
  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
     and exists(select 1 from public.flashcard_test_faults where session_id=v_session.id and user_id=v_user_id and stage='new_words_after_review') then
    raise exception 'flashcard_test_fault_new_words_after_review' using errcode='P0001';
  end if;
  select * into v_attempt from public.flashcard_attempts where id=v_attempt.id;
  v_judgment:=case when jsonb_typeof(v_attempt.judgment_json)='object' then v_attempt.judgment_json else '{}'::jsonb end;
  insert into public.app_events(legacy_id,user_id,event_name,payload)
  values('new_words_attempt:'||v_attempt.id::text,v_user_id,'new_words_attempt_judged',jsonb_build_object(
    'session_id',v_session.id,'sentence_id',v_card.id,'verdict',v_judgment->>'verdict','rating',v_attempt.final_rating,
    'sense_created',coalesce((v_judgment->>'_senseCreated')::boolean,false),'response_time_ms',v_attempt.response_time_ms,
    'client_attempt_id',v_attempt.client_attempt_id))
  on conflict(legacy_id) do nothing;
  update public.practice_sessions set presentation_count=(select count(*) from public.flashcard_attempts
    where practice_session_id=v_session.id and undone_at is null),updated_at=clock_timestamp() where id=v_session.id;
  return jsonb_build_object('status',v_status,'attempt',jsonb_build_object('id',v_attempt.id,'fields',to_jsonb(v_attempt)-'id'));
end;
$$;

create or replace function public.mark_new_words_attempt_reviewed(p_attempt_id text,p_review_applied boolean,p_resulting_review_state text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_user_id uuid:=public.current_user_id(); v_attempt public.flashcard_attempts%rowtype;
begin
  select a.* into v_attempt from public.flashcard_attempts a join public.practice_sessions ps on ps.id=a.practice_session_id
   where a.id::text=p_attempt_id and a.user_id=v_user_id and ps.user_id=v_user_id and ps.type='new_words' and ps.status='active' for update of a;
  if not found then return jsonb_build_object('status','not_found'); end if;
  update public.flashcard_attempts set review_applied=coalesce(p_review_applied,review_applied),
    resulting_review_state=coalesce(p_resulting_review_state,resulting_review_state) where id=v_attempt.id returning * into v_attempt;
  return jsonb_build_object('status','updated','attempt',jsonb_build_object('id',v_attempt.id,'fields',to_jsonb(v_attempt)-'id'));
end;
$$;

drop function if exists public.claim_flashcard_completion(text, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, jsonb);
drop function if exists public.finalize_flashcard_completion_effects(text, uuid, text);

create or replace function public.claim_flashcard_session_operation(
  p_session_id text,
  p_language_profile_id uuid,
  p_operation_id text,
  p_operation_kind text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_session public.practice_sessions%rowtype;
  v_operation public.flashcard_session_operations%rowtype;
begin
  if v_user_id is null or coalesce(length(p_operation_id), 0) not between 8 and 128
     or p_operation_kind not in ('attempt', 'undo', 'abandon') then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ps.* into v_session from public.practice_sessions ps
    join public.language_profiles lp on lp.id = ps.language_profile_id and lp.user_id = v_user_id
   where (ps.id::text = p_session_id or ps.legacy_id = p_session_id)
     and ps.user_id = v_user_id and ps.language_profile_id = p_language_profile_id
     and ps.type = 'flashcards' and ps.status in ('active', 'preparing')
   for update of ps;
  if not found then return jsonb_build_object('status', 'not_found'); end if;

  delete from public.flashcard_session_operations
   where session_id = v_session.id and expires_at <= clock_timestamp();
  select * into v_operation from public.flashcard_session_operations
   where session_id = v_session.id for update;
  if found and (v_operation.operation_id <> p_operation_id or v_operation.operation_kind <> p_operation_kind) then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into public.flashcard_session_operations
    (session_id, user_id, language_profile_id, operation_id, operation_kind, expires_at)
  values (v_session.id, v_user_id, p_language_profile_id, p_operation_id, p_operation_kind, clock_timestamp() + interval '2 minutes')
  on conflict (session_id) do update set expires_at = excluded.expires_at;
  return jsonb_build_object('status', 'claimed');
end;
$$;

create or replace function public.flashcard_rules_hash(p_value text) returns bigint
language plpgsql immutable strict set search_path = pg_catalog, public
as $$
declare v_hash bigint := 2166136261; v_i integer;
begin
  for v_i in 1..length(p_value) loop
    v_hash := ((v_hash # ascii(substr(p_value, v_i, 1))) * 16777619) % 4294967296;
  end loop;
  return v_hash;
end;
$$;

create or replace function public.flashcard_safe_json(p_value text) returns jsonb
language plpgsql immutable set search_path = pg_catalog, public
as $$
begin
  return coalesce(nullif(p_value,''),'{}')::jsonb;
exception when others then
  return '{}'::jsonb;
end;
$$;

create or replace function public.flashcard_normalize_answer(p_value text) returns text
language sql immutable set search_path = pg_catalog, public
as $$
  select regexp_replace(
    regexp_replace(lower(trim(replace(replace(replace(replace(normalize(coalesce(p_value,''), NFC),'’',''''),'‘',''''),'`',''''),'´',''''))),
      '^[[:space:].,;:!?¿¡()\[\]{}"“”«»…~。、！？।॥-]+|[[:space:].,;:!?¿¡()\[\]{}"“”«»…~。、！？।॥-]+$','','g'),
    '[[:space:]]+',' ','g')
$$;

create or replace function public.flashcard_strip_diacritics(p_value text) returns text
language sql immutable set search_path = pg_catalog, public
as $$
  select normalize(regexp_replace(normalize(coalesce(p_value,''), NFD), U&'[\0300-\036f]', '', 'g'), NFC)
$$;

create or replace function public.flashcard_without_article(p_value text) returns text
language sql immutable set search_path = pg_catalog, public
as $$
  select case when split_part(p_value,' ',1)=any(array['a','an','the','o','os','as','um','uma','unos','unas','el','la','los','las','un','una'])
    then substr(p_value,length(split_part(p_value,' ',1))+2) else p_value end
$$;

create or replace function public.flashcard_expected_next(p_session_id uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_queue jsonb; v_attempt record; v_expected jsonb; v_index integer := 0; v_seq integer := 0;
begin
  select coalesce(jsonb_agg(jsonb_build_object('cardId', c.id, 'presentationNumber', 1, 'dueAfterIndex', 0, 'seq', c.seq)
    order by c.seq), '[]'::jsonb), coalesce(max(c.seq), -1) + 1
    into v_queue, v_seq from (
      select source.id, row_number() over(order by source.initial_position,source.id)-1 as seq
      from public.flashcards source where source.practice_session_id=p_session_id
    ) c;
  for v_attempt in select a.flashcard_id, a.presentation_number, a.final_rating
    from public.flashcard_attempts a where a.practice_session_id = p_session_id and a.undone_at is null
    order by a.created_at, a.id
  loop
    select value into v_expected from jsonb_array_elements(v_queue)
      order by case when (value->>'dueAfterIndex')::integer <= v_index then 0 else 1 end,
        case when (value->>'dueAfterIndex')::integer <= v_index then -(value->>'dueAfterIndex')::integer else (value->>'dueAfterIndex')::integer end,
        case when (value->>'dueAfterIndex')::integer <= v_index then (value->>'seq')::integer else (value->>'presentationNumber')::integer end,
        (value->>'seq')::integer limit 1;
    if v_expected is null or v_expected->>'cardId' <> v_attempt.flashcard_id::text
       or (v_expected->>'presentationNumber')::integer <> v_attempt.presentation_number then
      return jsonb_build_object('invalid', true, 'index', v_index);
    end if;
    select coalesce(jsonb_agg(value order by (value->>'seq')::integer), '[]'::jsonb) into v_queue
      from jsonb_array_elements(v_queue) where not (value->>'cardId' = v_attempt.flashcard_id::text
        and (value->>'presentationNumber')::integer = v_attempt.presentation_number);
    if v_attempt.final_rating in ('forgot','hard') and v_attempt.presentation_number < 3 then
      v_queue := v_queue || jsonb_build_array(jsonb_build_object(
        'cardId', v_attempt.flashcard_id, 'presentationNumber', v_attempt.presentation_number + 1,
        'dueAfterIndex', v_index + 1 + case when v_attempt.final_rating = 'forgot' then 3 else 5 end, 'seq', v_seq));
      v_seq := v_seq + 1;
    end if;
    v_index := v_index + 1;
  end loop;
  select value into v_expected from jsonb_array_elements(v_queue)
    order by case when (value->>'dueAfterIndex')::integer <= v_index then 0 else 1 end,
      case when (value->>'dueAfterIndex')::integer <= v_index then -(value->>'dueAfterIndex')::integer else (value->>'dueAfterIndex')::integer end,
      case when (value->>'dueAfterIndex')::integer <= v_index then (value->>'seq')::integer else (value->>'presentationNumber')::integer end,
      (value->>'seq')::integer limit 1;
  return v_expected;
end;
$$;

create or replace function public.flashcard_adaptive_review(
  p_state jsonb, p_attempts jsonb, p_now timestamptz, p_timezone text, p_seed text
) returns jsonb language plpgsql set search_path = pg_catalog, public
as $$
declare
  v_familiarity numeric := least(10, greatest(0, coalesce((p_state->>'familiarity_score')::numeric, 0)));
  v_interval integer := least(365, greatest(1, coalesce((p_state->>'review_interval_days')::numeric, 1)::integer));
  v_ease numeric := least(2.8, greatest(1.3, coalesce((p_state->>'review_ease')::numeric, 2.3)));
  v_streak integer := least(100000, greatest(0, coalesce((p_state->>'review_streak')::numeric, 0)::integer));
  v_lapses integer := least(100000, greatest(0, coalesce((p_state->>'lapse_count')::numeric, 0)::integer));
  v_graduated boolean := case when p_state ? 'learning_step' and p_state->>'learning_step' is not null then (p_state->>'learning_step')::integer > 2
    else p_state->>'review_state' = 'review' or (p_state->>'review_state' = 'difficult' and v_interval > 3) end;
  v_step integer; v_due_days integer := v_interval; v_rating text; v_last_rating text := p_state->>'last_rating';
  v_average integer := least(300000, greatest(0, coalesce((p_state->>'average_response_time_ms')::numeric, 0)::integer));
  v_attempt jsonb; v_response integer; v_target integer; v_factor numeric; v_next_step integer; v_base integer; v_range integer; v_offset integer;
  v_state text; v_relearning boolean; v_timezone text := coalesce(nullif(p_timezone,''), 'UTC'); v_due timestamptz; v_leech timestamptz;
begin
  v_step := case when v_graduated then 3 else least(2, greatest(0, coalesce((p_state->>'learning_step')::numeric, 0)::integer)) end;
  for v_attempt in select value from jsonb_array_elements(p_attempts) loop
    v_rating := v_attempt->>'rating';
    v_response := least(300000, greatest(0, coalesce((v_attempt->>'responseTimeMs')::numeric, 0)::integer));
    v_target := case v_attempt->>'cardType' when 'native_to_target' then 4000 when 'cloze' then 6000 when 'listening' then 7000 else 3000 end;
    v_factor := case when v_response = 0 then 1 when v_response <= v_target * 0.7 then 1.08 when v_response >= v_target * 1.6 then 0.9 else 1 end;
    if not v_graduated then
      v_relearning := v_lapses > 0;
      if v_rating = 'forgot' then
        v_step := 0; v_ease := greatest(1.3, v_ease - 0.25); v_streak := 0;
        v_familiarity := greatest(0, v_familiarity - 2);
        if v_relearning then v_lapses := v_lapses + 1; end if;
        v_due_days := 1;
      elsif v_rating = 'hard' then
        v_ease := greatest(1.3, v_ease - 0.08); v_streak := greatest(0, v_streak - 1);
        v_familiarity := greatest(0, v_familiarity - 0.5);
        v_due_days := case when v_step <= 1 then 1 else 3 end;
      else
        v_streak := v_streak + 1;
        v_next_step := v_step + case when v_rating = 'easy' then 2 else 1 end;
        if v_rating = 'easy' then
          v_ease := least(2.8, v_ease + 0.1); v_familiarity := least(10, v_familiarity + 1.2);
        else
          v_familiarity := least(10, v_familiarity + 1);
        end if;
        if v_next_step > 2 then
          v_graduated := true; v_step := 3;
          v_base := case when v_relearning
            then greatest(4, round(v_interval * case when v_rating = 'easy' then 0.75 else 0.5 end)::integer)
            when v_rating = 'easy' then 15 else 7 end;
          v_interval := v_base;
          if coalesce(p_seed,'') <> '' and v_interval >= 7 then
            v_range := greatest(1, round(v_interval * 0.1)::integer);
            v_offset := (public.flashcard_rules_hash(p_seed || ':' || v_interval::text) % (2 * v_range + 1))::integer - v_range;
            v_interval := least(365, greatest(1, v_interval + v_offset));
          end if;
          v_due_days := v_interval;
        else
          v_step := v_next_step; v_due_days := case when v_step <= 1 then 1 else 3 end;
        end if;
      end if;
    elsif v_rating = 'forgot' then
      v_graduated := false; v_step := 0; v_lapses := v_lapses + 1;
      v_ease := greatest(1.3, v_ease - 0.25); v_streak := 0;
      v_familiarity := greatest(0, v_familiarity - 2); v_due_days := 1;
    elsif v_rating = 'hard' then
      v_interval := least(4, greatest(1, round(v_interval * 1.2 * v_factor)::integer));
      v_ease := greatest(1.3, v_ease - 0.08); v_streak := greatest(0, v_streak - 1);
      v_familiarity := greatest(0, v_familiarity - 0.5); v_due_days := v_interval;
    else
      v_streak := v_streak + 1;
      v_base := case when v_rating = 'easy'
        then (array[7,15,30,60])[least(v_streak,4)]
        else (array[3,7,15,30])[least(v_streak,4)] end;
      v_interval := least(365, greatest(1, round(greatest(v_base, v_interval *
        case when v_rating = 'easy' then (v_ease + 0.35) * 1.25 else v_ease end * v_factor))::integer));
      if coalesce(p_seed,'') <> '' and v_interval >= 7 then
        v_range := greatest(1, round(v_interval * 0.1)::integer);
        v_offset := (public.flashcard_rules_hash(p_seed || ':' || v_interval::text) % (2 * v_range + 1))::integer - v_range;
        v_interval := least(365, greatest(1, v_interval + v_offset));
      end if;
      if v_rating = 'easy' then
        v_ease := least(2.8, v_ease + 0.1); v_familiarity := least(10, v_familiarity + 1.2);
      else
        v_familiarity := least(10, v_familiarity + 1);
      end if;
      v_due_days := v_interval;
    end if;
    if v_response > 0 then v_average := case when v_average > 0 then round((v_average + v_response) / 2.0)::integer else v_response end; end if;
  end loop;
  v_leech := case when v_lapses >= 4 then coalesce((p_state->>'leech_flagged_at')::timestamptz, p_now)
    else (p_state->>'leech_flagged_at')::timestamptz end;
  v_state := case when p_state->>'review_state' = 'suspended' then 'suspended'
    when (v_rating = 'forgot' and v_last_rating = 'forgot') or (v_rating = 'hard' and v_last_rating = 'hard')
      or (v_lapses >= 3 and v_streak <= 1) or (v_average >= 8000 and v_streak >= 2) then substr('difficult',1,10)
    when v_graduated then 'review' else 'learning' end;
  begin
    perform p_now at time zone v_timezone;
  exception when invalid_parameter_value then v_timezone := 'UTC'; end;
  v_due := ((((p_now at time zone v_timezone)::date + v_due_days)::text || ' 09:00')::timestamp at time zone v_timezone);
  return jsonb_build_object(
    'familiarity_score', round(v_familiarity,1), 'review_due_at', v_due, 'review_interval_days', v_interval,
    'review_ease', round(v_ease,2), 'review_streak', v_streak, 'lapse_count', v_lapses,
    'learning_step', v_step, 'last_reviewed_at', p_now, 'last_rating', v_rating,
    'average_response_time_ms', v_average, 'review_state', v_state, 'review_version', 'srs-v2',
    'leech_flagged_at', v_leech
  );
end;
$$;

create or replace function public.flashcard_apply_attempt_review(p_attempt_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_attempt public.flashcard_attempts%rowtype; v_card public.flashcards%rowtype;
  v_session public.practice_sessions%rowtype; v_user public.users%rowtype;
  v_word public.words%rowtype; v_sense public.word_senses%rowtype;
  v_state jsonb; v_next jsonb; v_snapshot jsonb := '{}'::jsonb; v_word_id uuid;
begin
  select * into v_attempt from public.flashcard_attempts where id = p_attempt_id for update;
  if not found or coalesce(v_attempt.review_applied,false) then return; end if;
  select * into v_card from public.flashcards where id = v_attempt.flashcard_id and practice_session_id = v_attempt.practice_session_id;
  select * into v_session from public.practice_sessions where id = v_attempt.practice_session_id;
  select * into v_user from public.users where id = v_attempt.user_id;
  if v_card.card_type = 'listening' and coalesce(v_attempt.audio_failed,false) then
    update public.flashcard_attempts set review_applied = true where id = p_attempt_id;
    return;
  end if;
  for v_word_id in
    select v_card.target_word_id union
    select jsonb_array_elements_text(coalesce(v_card.supporting_word_ids,'[]'::jsonb))::uuid
  loop
    select * into v_word from public.words where id = v_word_id and user_id = v_attempt.user_id
      and language_profile_id = v_session.language_profile_id for update;
    if not found then continue; end if;
    v_snapshot := v_snapshot || jsonb_build_object(v_word.id::text, to_jsonb(v_word) - array['id','legacy_id','Name','user_id','language_profile_id','canonical_key','lemma','display_text','translation','part_of_speech','forms_json','total_uses','last_used_at','first_used_at','implicit_review_at']);
    if v_word.id = v_card.target_word_id and v_card.target_sense_id is not null then
      select * into v_sense from public.word_senses where id = v_card.target_sense_id and word_id = v_word.id for update;
      if found then
        v_snapshot := v_snapshot || jsonb_build_object('sense:' || v_sense.id::text, to_jsonb(v_sense) - array['id','legacy_id','Name','word_id','sense_key','translation','part_of_speech','example_sentence','source','is_primary','sense_order','total_uses','created_at']);
        v_next := public.flashcard_adaptive_review(to_jsonb(v_sense), jsonb_build_array(jsonb_build_object(
          'rating',v_attempt.final_rating,'responseTimeMs',v_attempt.response_time_ms,'cardType',v_card.card_type
        )), v_attempt.created_at, v_user.timezone, v_sense.id::text);
        update public.word_senses set
          review_due_at=(v_next->>'review_due_at')::timestamptz, review_interval_days=(v_next->>'review_interval_days')::numeric,
          review_ease=(v_next->>'review_ease')::numeric, review_streak=(v_next->>'review_streak')::integer,
          lapse_count=(v_next->>'lapse_count')::integer, learning_step=(v_next->>'learning_step')::integer,
          last_reviewed_at=(v_next->>'last_reviewed_at')::timestamptz, last_rating=v_next->>'last_rating',
          average_response_time_ms=(v_next->>'average_response_time_ms')::numeric, review_state=v_next->>'review_state',
          review_version=v_next->>'review_version', leech_flagged_at=(v_next->>'leech_flagged_at')::timestamptz
        where id = v_sense.id;
        update public.words w set
          review_due_at=(select min(s.review_due_at) from public.word_senses s where s.word_id=w.id and s.review_state <> 'suspended'),
          review_state=(select case max(case s.review_state when 'difficult' then 4 when 'learning' then 3 when 'review' then 2 when 'new' then 1 else 0 end)
            when 4 then 'difficult' when 3 then 'learning' when 2 then 'review' when 1 then 'new' else 'suspended' end from public.word_senses s where s.word_id=w.id),
          review_streak=(select min(coalesce(s.review_streak,0)) from public.word_senses s where s.word_id=w.id),
          lapse_count=(select sum(coalesce(s.lapse_count,0)) from public.word_senses s where s.word_id=w.id),
          last_reviewed_at=(select max(s.last_reviewed_at) from public.word_senses s where s.word_id=w.id),
          last_rating=(select s.last_rating from public.word_senses s where s.word_id=w.id order by s.last_reviewed_at desc nulls last, s.id limit 1)
        where w.id=v_word.id;
        continue;
      end if;
    end if;
    v_next := public.flashcard_adaptive_review(to_jsonb(v_word), jsonb_build_array(jsonb_build_object(
      'rating',v_attempt.final_rating,'responseTimeMs',v_attempt.response_time_ms,'cardType',v_card.card_type
    )), v_attempt.created_at, v_user.timezone, v_word.id::text);
    update public.words set
      familiarity_score=(v_next->>'familiarity_score')::numeric, review_due_at=(v_next->>'review_due_at')::timestamptz,
      review_interval_days=(v_next->>'review_interval_days')::numeric, review_ease=(v_next->>'review_ease')::numeric,
      review_streak=(v_next->>'review_streak')::integer, lapse_count=(v_next->>'lapse_count')::integer,
      learning_step=(v_next->>'learning_step')::integer, last_reviewed_at=(v_next->>'last_reviewed_at')::timestamptz,
      last_rating=v_next->>'last_rating', average_response_time_ms=(v_next->>'average_response_time_ms')::numeric,
      review_state=v_next->>'review_state', review_version=v_next->>'review_version',
      leech_flagged_at=(v_next->>'leech_flagged_at')::timestamptz
    where id=v_word.id;
  end loop;
  update public.flashcard_attempts set review_applied=true, review_snapshot=v_snapshot,
    resulting_review_state=(select w.review_state from public.words w where w.id=v_card.target_word_id)
    where id=p_attempt_id;
end;
$$;

create or replace function public.record_flashcard_attempt(
  p_session_id text, p_language_profile_id uuid, p_client_attempt_id text,
  p_card_id text, p_presentation_number integer, p_user_answer text,
  p_rating text, p_difficulty text, p_remembered boolean, p_forgot boolean,
  p_used_speech boolean, p_response_time_ms integer, p_audio_replay_count integer,
  p_used_slow_audio boolean, p_audio_failed boolean
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id(); v_session public.practice_sessions%rowtype;
  v_card public.flashcards%rowtype; v_existing public.flashcard_attempts%rowtype; v_record public.flashcard_attempts%rowtype;
  v_expected jsonb; v_normalized text; v_expected_answer text; v_match text; v_suggested text; v_rating text; v_now timestamptz:=clock_timestamp();
begin
  if v_user_id is null or coalesce(length(p_client_attempt_id),0) not between 8 and 128
     or coalesce(length(p_user_answer),0)>300 or p_presentation_number not between 1 and 3 then
    return jsonb_build_object('status','invalid');
  end if;
  select ps.* into v_session from public.practice_sessions ps join public.language_profiles lp on lp.id=ps.language_profile_id and lp.user_id=v_user_id
    where (ps.id::text=p_session_id or ps.legacy_id=p_session_id) and ps.user_id=v_user_id
      and ps.language_profile_id=p_language_profile_id and ps.type='flashcards' and ps.status='active' for update of ps;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
     and exists(select 1 from public.flashcard_test_faults where session_id=v_session.id and user_id=v_user_id and stage='hold_attempt') then
    perform pg_sleep(1);
  end if;
  select * into v_existing from public.flashcard_attempts where practice_session_id=v_session.id and client_attempt_id=p_client_attempt_id;
  if found then return jsonb_build_object('status','recorded','attempt',jsonb_build_object('id',v_existing.id,'fields',to_jsonb(v_existing)-'id')); end if;
  if exists(select 1 from public.flashcard_session_operations where session_id=v_session.id
    and (operation_id<>p_client_attempt_id or operation_kind<>'attempt') and expires_at>v_now) then
    return jsonb_build_object('status','busy');
  end if;
  v_expected:=public.flashcard_expected_next(v_session.id);
  if v_expected is null or coalesce((v_expected->>'invalid')::boolean,false)
     or v_expected->>'cardId'<>p_card_id or (v_expected->>'presentationNumber')::integer<>p_presentation_number then
    return jsonb_build_object('status','queue_conflict');
  end if;
  select * into v_card from public.flashcards where id::text=p_card_id and practice_session_id=v_session.id and user_id=v_user_id;
  if not found then return jsonb_build_object('status','queue_conflict'); end if;
  v_normalized:=public.flashcard_normalize_answer(p_user_answer);
  v_expected_answer:=public.flashcard_normalize_answer(v_card.expected_answer);
  if coalesce(p_forgot,false) or v_normalized='' then v_match:='incorrect';
  elsif v_normalized=v_expected_answer then v_match:='exact';
  elsif exists(select 1 from jsonb_array_elements_text(coalesce(v_card.accepted_answers,'[]'::jsonb)) a
    where public.flashcard_normalize_answer(a)=v_normalized) then v_match:='acceptable';
  elsif public.flashcard_strip_diacritics(v_normalized)=public.flashcard_strip_diacritics(v_expected_answer) then v_match:='minor_error';
  elsif public.flashcard_without_article(v_normalized)=public.flashcard_without_article(v_expected_answer) then v_match:='minor_error';
  elsif position(' ' in v_normalized)>0 or position(' ' in v_expected_answer)>0 then v_match:='unknown'; else v_match:='incorrect'; end if;
  v_suggested:=case when coalesce(p_forgot,false) or v_match='incorrect' then 'forgot'
    when v_match in ('minor_error','unknown') then 'hard'
    when coalesce(p_response_time_ms,0)>0 and p_response_time_ms<=case when v_card.card_type='cloze' then 10000 else 6000 end then 'easy' else 'good' end;
  v_rating:=case when p_remembered=false then 'forgot'
    when p_difficulty='hard' and v_match not in ('incorrect','unknown') and not coalesce(p_forgot,false) then 'hard'
    when p_difficulty='easy' and v_match not in ('incorrect','unknown') and not coalesce(p_forgot,false) then v_suggested
    when p_remembered=true and (coalesce(p_forgot,false) or v_match='incorrect') then 'hard'
    when p_remembered=true then v_suggested
    when p_rating in ('forgot','hard','good','easy') then p_rating
    when v_match in ('incorrect','unknown') or coalesce(p_forgot,false) then 'forgot' else v_suggested end;
  insert into public.flashcard_attempts(user_id,practice_session_id,flashcard_id,word_id,sense_id,presentation_number,client_attempt_id,
    user_answer,normalized_answer,match_result,suggested_rating,final_rating,was_correct,response_time_ms,used_speech,audio_replay_count,
    used_slow_audio,answered_after_audio_replay,audio_failed,review_applied,created_at)
  values(v_user_id,v_session.id,v_card.id,v_card.target_word_id,v_card.target_sense_id,p_presentation_number,p_client_attempt_id,
    left(coalesce(p_user_answer,''),300),v_normalized,v_match,v_suggested,v_rating,v_rating in ('good','easy'),
    least(300000,greatest(0,coalesce(p_response_time_ms,0))),coalesce(p_used_speech,false),
    least(30,greatest(0,coalesce(p_audio_replay_count,0))),coalesce(p_used_slow_audio,false),
    coalesce(p_audio_replay_count,0)>0,coalesce(p_audio_failed,false),false,v_now) returning * into v_record;
  perform public.flashcard_apply_attempt_review(v_record.id);
  insert into public.app_events(user_id,event_name,payload) values(v_user_id,'flashcard_attempt_evaluated',jsonb_build_object(
    'session_id',v_session.id,'flashcard_id',v_card.id,'presentation_number',p_presentation_number,'rating',v_rating,
    'match_result',v_match,'used_speech',coalesce(p_used_speech,false),'audio_replay_count',least(30,greatest(0,coalesce(p_audio_replay_count,0))),
    'audio_failed',coalesce(p_audio_failed,false),'client_attempt_id',p_client_attempt_id));
  if coalesce(p_audio_failed,false) then
    insert into public.app_events(user_id,event_name,payload) values(v_user_id,'flashcard_audio_fallback_activated',jsonb_build_object(
      'session_id',v_session.id,'flashcard_id',v_card.id,'client_attempt_id',p_client_attempt_id));
  end if;
  update public.practice_sessions set presentation_count=(select count(*) from public.flashcard_attempts where practice_session_id=v_session.id and undone_at is null),updated_at=v_now where id=v_session.id;
  select * into v_record from public.flashcard_attempts where id=v_record.id;
  return jsonb_build_object('status','recorded','attempt',jsonb_build_object('id',v_record.id,'fields',to_jsonb(v_record)-'id'));
end;
$$;

create or replace function public.release_flashcard_session_operation(
  p_session_id text,
  p_language_profile_id uuid,
  p_operation_id text
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_user_id uuid := public.current_user_id();
begin
  delete from public.flashcard_session_operations o using public.practice_sessions ps
   where o.session_id = ps.id and (ps.id::text = p_session_id or ps.legacy_id = p_session_id)
     and o.user_id = v_user_id and o.language_profile_id = p_language_profile_id
     and o.operation_id = p_operation_id and ps.user_id = v_user_id;
  return found;
end;
$$;

create or replace function public.undo_flashcard_attempt_durable(
  p_session_id text,
  p_language_profile_id uuid,
  p_operation_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_session public.practice_sessions%rowtype;
  v_attempt public.flashcard_attempts%rowtype;
  v_entry record;
  v_fields jsonb;
  v_word_id uuid;
  v_sense_id uuid;
  v_now timestamptz := clock_timestamp();
begin
  if v_user_id is null or coalesce(length(p_operation_id), 0) not between 8 and 128 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ps.* into v_session from public.practice_sessions ps
    join public.language_profiles lp on lp.id=ps.language_profile_id and lp.user_id=v_user_id
   where (ps.id::text=p_session_id or ps.legacy_id=p_session_id)
     and ps.user_id=v_user_id and ps.language_profile_id=p_language_profile_id
     and ps.type='flashcards' and ps.status='active' for update of ps;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
     and exists(select 1 from public.flashcard_test_faults where session_id=v_session.id and user_id=v_user_id and stage='hold_undo') then
    perform pg_sleep(1);
  end if;
  if exists(select 1 from public.flashcard_session_operations o where o.session_id=v_session.id
    and o.expires_at>v_now and (o.operation_id<>p_operation_id or o.operation_kind<>'undo')) then
    return jsonb_build_object('status','busy');
  end if;
  select * into v_attempt from public.flashcard_attempts a
   where a.practice_session_id=v_session.id and a.user_id=v_user_id and a.undone_at is null
   order by a.created_at desc,a.id desc limit 1 for update;
  if not found then return jsonb_build_object('status','nothing_to_undo'); end if;

  for v_entry in select key,value from jsonb_each(coalesce(v_attempt.review_snapshot,'{}'::jsonb)) loop
    v_fields := v_entry.value;
    if left(v_entry.key,6)='sense:' then
      begin v_sense_id := substr(v_entry.key,7)::uuid; exception when invalid_text_representation then continue; end;
      update public.word_senses s set
        review_due_at=(v_fields->>'review_due_at')::timestamptz,
        review_interval_days=(v_fields->>'review_interval_days')::numeric,
        review_ease=(v_fields->>'review_ease')::numeric,
        review_streak=(v_fields->>'review_streak')::integer,
        lapse_count=(v_fields->>'lapse_count')::integer,
        learning_step=(v_fields->>'learning_step')::integer,
        last_reviewed_at=(v_fields->>'last_reviewed_at')::timestamptz,
        last_rating=v_fields->>'last_rating',
        average_response_time_ms=(v_fields->>'average_response_time_ms')::numeric,
        review_state=v_fields->>'review_state', review_version=v_fields->>'review_version',
        leech_flagged_at=(v_fields->>'leech_flagged_at')::timestamptz
       where s.id=v_sense_id and exists(select 1 from public.words w where w.id=s.word_id
         and w.user_id=v_user_id and w.language_profile_id=p_language_profile_id);
    else
      begin v_word_id := v_entry.key::uuid; exception when invalid_text_representation then continue; end;
      update public.words w set
        familiarity_score=(v_fields->>'familiarity_score')::numeric,
        review_due_at=(v_fields->>'review_due_at')::timestamptz,
        review_interval_days=(v_fields->>'review_interval_days')::numeric,
        review_ease=(v_fields->>'review_ease')::numeric,
        review_streak=(v_fields->>'review_streak')::integer,
        lapse_count=(v_fields->>'lapse_count')::integer,
        learning_step=(v_fields->>'learning_step')::integer,
        last_reviewed_at=(v_fields->>'last_reviewed_at')::timestamptz,
        last_rating=v_fields->>'last_rating',
        average_response_time_ms=(v_fields->>'average_response_time_ms')::numeric,
        review_state=v_fields->>'review_state', review_version=v_fields->>'review_version',
        leech_flagged_at=(v_fields->>'leech_flagged_at')::timestamptz
       where w.id=v_word_id and w.user_id=v_user_id and w.language_profile_id=p_language_profile_id;
    end if;
  end loop;
  update public.flashcard_attempts set undone_at=v_now,review_applied=false where id=v_attempt.id;
  update public.practice_sessions set presentation_count=(select count(*) from public.flashcard_attempts
    where practice_session_id=v_session.id and undone_at is null),updated_at=v_now where id=v_session.id;
  insert into public.app_events(user_id,event_name,payload) values(v_user_id,'flashcard_attempt_undone',jsonb_build_object(
    'session_id',v_session.id,'flashcard_id',v_attempt.flashcard_id,'presentation_number',v_attempt.presentation_number));
  return jsonb_build_object('status','undone','cardId',v_attempt.flashcard_id,'presentationNumber',v_attempt.presentation_number);
end;
$$;

create or replace function public.complete_flashcard_practice_durable(
  p_session_id text,
  p_language_profile_id uuid,
  p_client_completion_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_session public.practice_sessions%rowtype;
  v_user public.users%rowtype;
  v_ledger public.flashcard_completion_effects%rowtype;
  v_focus jsonb;
  v_result jsonb;
  v_card_count integer;
  v_attempt_count integer;
  v_correct integer;
  v_score integer;
  v_first_correct integer;
  v_recovered integer;
  v_reviewed integer;
  v_average integer;
  v_slow integer;
  v_difficult integer;
  v_duration integer;
  v_production integer;
  v_comprehension integer;
  v_listening integer;
  v_achievement_inserted integer := 0;
  v_xp_delta integer := 15;
  v_day date;
  v_quest_key text;
  v_quest_amount integer;
  v_quest_total integer := 0;
  v_quest_keys jsonb;
  v_unlocked jsonb := '[]'::jsonb;
  v_achievement record;
  v_quest record;
  v_conversations integer;
  v_flashcard_sessions integer;
  v_best_score integer;
  v_words_saved integer;
  v_words_consolidated integer;
  v_new_words integer;
  v_senses integer;
  v_started_simulation boolean;
  v_used_focus boolean;
  v_days_since integer;
  v_conversations_today integer;
  v_flashcards_today integer;
  v_best_today integer;
  v_new_words_today integer;
  v_minutes_today integer;
  v_conversation_seconds integer;
  v_flashcard_seconds integer;
  v_new_words_seconds integer;
  v_introduced_today integer := 0;
  v_due_today integer;
  v_new_available integer;
  v_queue_count integer;
  v_day_end timestamptz;
  v_timezone text;
  v_now timestamptz := clock_timestamp();
begin
  if v_user_id is null or coalesce(length(p_client_completion_id), 0) not between 8 and 128 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ps.* into v_session from public.practice_sessions ps
    join public.language_profiles lp on lp.id = ps.language_profile_id and lp.user_id = v_user_id
   where (ps.id::text = p_session_id or ps.legacy_id = p_session_id)
     and ps.user_id = v_user_id and ps.language_profile_id = p_language_profile_id
     and ps.type = 'flashcards'
   for update of ps;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
     and exists(select 1 from public.flashcard_test_faults where session_id=v_session.id and user_id=v_user_id and stage='hold_complete') then
    perform pg_sleep(1);
  end if;

  delete from public.flashcard_session_operations where session_id = v_session.id and expires_at <= v_now;
  if exists (select 1 from public.flashcard_session_operations where session_id = v_session.id) then
    return jsonb_build_object('status', 'busy');
  end if;

  select * into v_ledger from public.flashcard_completion_effects
   where session_id = v_session.id and user_id = v_user_id and language_profile_id = p_language_profile_id
   for update;
  if found then
    if v_ledger.completion_id <> p_client_completion_id then return jsonb_build_object('status', 'conflict'); end if;
    if v_ledger.state = 'effects_completed' then return jsonb_build_object('status', 'effects_completed', 'result', v_ledger.result); end if;
  elsif v_session.status <> 'active' then
    return jsonb_build_object('status', 'conflict');
  end if;

  perform 1 from public.flashcard_attempts a
   where a.practice_session_id = v_session.id and a.undone_at is null for update;
  if public.flashcard_expected_next(v_session.id) is not null then
    return jsonb_build_object('status', 'queue_incomplete');
  end if;
  select count(*) into v_card_count from public.flashcards c where c.practice_session_id = v_session.id;
  select count(*) into v_attempt_count from public.flashcard_attempts a
   where a.practice_session_id = v_session.id and a.undone_at is null;
  if v_card_count < 1 or v_card_count > 30 or v_attempt_count < v_card_count or v_attempt_count > v_card_count * 3
     or exists (
       select 1 from public.flashcards c
        where c.practice_session_id = v_session.id and not exists (
          select 1 from public.flashcard_attempts a where a.practice_session_id = v_session.id
            and a.flashcard_id = c.id and a.user_id = v_user_id and a.undone_at is null
        )
     )
     or exists (
       select 1 from public.flashcard_attempts a join public.flashcards c on c.id = a.flashcard_id
        where a.practice_session_id = v_session.id and a.undone_at is null
          and (c.practice_session_id <> v_session.id or a.user_id <> v_user_id or a.word_id <> c.target_word_id)
     )
     or exists (
       select 1 from (
         select c.id, count(a.id) as attempts, min(a.presentation_number) as first_presentation,
                max(a.presentation_number) as last_presentation,
                (array_agg(a.final_rating order by a.presentation_number desc))[1] as last_rating
           from public.flashcards c join public.flashcard_attempts a on a.flashcard_id = c.id
            and a.practice_session_id = v_session.id and a.undone_at is null
          where c.practice_session_id = v_session.id group by c.id
       ) q where q.first_presentation <> 1 or q.last_presentation <> q.attempts or q.attempts > 3
          or (q.last_rating in ('forgot', 'hard') and q.last_presentation < 3)
     ) then
    return jsonb_build_object('status', 'queue_incomplete');
  end if;

  with live as (
    select a.*, c.card_type, c.target_word_id, coalesce(c.supporting_word_ids, '[]'::jsonb) as supporting_word_ids,
           row_number() over (partition by c.id order by a.presentation_number) as first_rank,
           row_number() over (partition by c.id order by a.presentation_number desc) as final_rank
      from public.flashcard_attempts a join public.flashcards c on c.id = a.flashcard_id
     where a.practice_session_id = v_session.id and a.undone_at is null
  ), stats as (
    select count(*) filter (where final_rank = 1 and final_rating in ('good','easy'))::integer as correct,
           count(*) filter (where first_rank = 1 and final_rating in ('good','easy'))::integer as first_correct,
           count(*) filter (where final_rank = 1 and final_rating in ('good','easy') and
             exists (select 1 from live earlier where earlier.flashcard_id = live.flashcard_id and earlier.first_rank = 1 and earlier.final_rating not in ('good','easy')))::integer as recovered,
           round(avg(response_time_ms))::integer as average_ms,
           case when count(*) filter (where final_rank = 1 and card_type in ('native_to_target','cloze')) = 0 then null else
             round(100.0 * count(*) filter (where final_rank = 1 and card_type in ('native_to_target','cloze') and final_rating in ('good','easy')) /
               count(*) filter (where final_rank = 1 and card_type in ('native_to_target','cloze')))::integer end as production,
           case when count(*) filter (where final_rank = 1 and card_type = 'target_to_native') = 0 then null else
             round(100.0 * count(*) filter (where final_rank = 1 and card_type = 'target_to_native' and final_rating in ('good','easy')) /
               count(*) filter (where final_rank = 1 and card_type = 'target_to_native'))::integer end as comprehension,
           case when count(*) filter (where final_rank = 1 and card_type = 'listening') = 0 then null else
             round(100.0 * count(*) filter (where final_rank = 1 and card_type = 'listening' and final_rating in ('good','easy')) /
               count(*) filter (where final_rank = 1 and card_type = 'listening'))::integer end as listening
      from live
  ) select correct, first_correct, recovered, average_ms, production, comprehension, listening
      into v_correct, v_first_correct, v_recovered, v_average, v_production, v_comprehension, v_listening from stats;

  v_score := round(100.0 * v_correct / v_card_count);
  v_duration := least(86400, greatest(0, extract(epoch from (v_now - coalesce(v_session.started_at, v_session.created_at)))::integer));
  -- Recovery runs before derived result/effects so an interrupted incremental
  -- write produces the same difficult/reviewed state as the normal path.
  for v_quest_key in select a.id::text from public.flashcard_attempts a
    where a.practice_session_id=v_session.id and a.undone_at is null and not coalesce(a.review_applied,false)
    order by a.created_at,a.id
  loop
    perform public.flashcard_apply_attempt_review(v_quest_key::uuid);
  end loop;
  with reviewed_ids as (
    select distinct ids.id from public.flashcard_attempts a join public.flashcards c on c.id=a.flashcard_id
    cross join lateral (
      select c.target_word_id as id union
      select jsonb_array_elements_text(coalesce(c.supporting_word_ids,'[]'::jsonb))::uuid
    ) ids
    where a.practice_session_id=v_session.id and a.undone_at is null
      and not (c.card_type='listening' and coalesce(a.audio_failed,false))
  ) select count(*), count(*) filter(where w.review_state='difficult')
    into v_reviewed, v_difficult from reviewed_ids r join public.words w on w.id=r.id
      and w.user_id=v_user_id and w.language_profile_id=p_language_profile_id;
  with slow_ids as (
    select distinct ids.id from public.flashcard_attempts a join public.flashcards c on c.id=a.flashcard_id
    cross join lateral (
      select c.target_word_id as id union
      select jsonb_array_elements_text(coalesce(c.supporting_word_ids,'[]'::jsonb))::uuid
    ) ids
    where a.practice_session_id=v_session.id and a.undone_at is null and a.response_time_ms>=8000
  ) select count(*) into v_slow from slow_ids;

  v_result := jsonb_build_object(
    'score', v_score, 'correctCards', v_correct, 'wrongCards', v_card_count - v_correct,
    'totalCards', v_card_count, 'reviewedWords', v_reviewed, 'uniqueCardCount', v_card_count,
    'presentationCount', v_attempt_count, 'firstAttemptCorrect', v_first_correct,
    'recoveredCards', v_recovered, 'firstAttemptAccuracy', round(100.0 * v_first_correct / v_card_count)::integer,
    'eventualRecallAccuracy', v_score, 'productionAccuracy', v_production,
    'comprehensionAccuracy', v_comprehension, 'listeningAccuracy', v_listening,
    'averageResponseTimeMs', coalesce(v_average, 0), 'durationSeconds', v_duration,
    'difficultWords', v_difficult, 'slowWords', v_slow, 'achievementsUnlocked', '[]'::jsonb
  );
  if v_ledger.session_id is null then
    insert into public.flashcard_completion_effects (session_id, user_id, language_profile_id, completion_id, result)
      values (v_session.id, v_user_id, p_language_profile_id, p_client_completion_id, v_result);
  else
    v_result := v_ledger.result;
    v_score := coalesce((v_result ->> 'score')::integer, 0);
  end if;

  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
    and exists(select 1 from public.flashcard_test_faults f where f.session_id=v_session.id
    and f.user_id=v_user_id and f.stage='after_reviews') then
    raise exception 'flashcard_test_fault_after_reviews' using errcode='P0001';
  end if;

  select * into v_user from public.users where id = v_user_id for update;
  v_timezone := coalesce(nullif(v_user.timezone,''),'UTC');
  begin v_day := (v_now at time zone v_timezone)::date;
  exception when invalid_parameter_value then v_timezone := 'UTC'; v_day := (v_now at time zone 'UTC')::date; end;
  v_day_end := ((v_day + 1)::timestamp at time zone v_timezone) - interval '1 second';

  -- Same lifetime snapshot evaluated by previewAchievements in TypeScript. The
  -- current flashcard completion is projected because its session row is still active.
  select count(*)::integer, coalesce(bool_or(interaction_mode='simulation'),false)
    into v_conversations,v_started_simulation from public.conversations
   where user_id=v_user_id and status='completed';
  select count(*)::integer + 1,
         greatest(coalesce(max(score),0)::integer,v_score)
    into v_flashcard_sessions,v_best_score from public.practice_sessions
   where user_id=v_user_id and type='flashcards' and status='completed';
  select count(*)::integer,count(*) filter(where review_state='review')::integer
    into v_words_saved,v_words_consolidated from public.words where user_id=v_user_id and review_state is not null;
  select coalesce(sum(selected_word_count),0)::integer into v_new_words
    from public.practice_sessions where user_id=v_user_id and type='new_words' and status='completed';
  select count(*)::integer into v_senses from public.app_events
    where user_id=v_user_id and event_name='new_words_attempt_judged' and coalesce((payload->>'sense_created')::boolean,false);
  select exists(select 1 from public.app_events where user_id=v_user_id and event_name in
    ('progress_focus_practice_started','calendar_feedback_practice_started')) into v_used_focus;
  v_days_since := case when v_user.last_practice_day is null then 0 else greatest(0,v_day-v_user.last_practice_day) end;

  for v_achievement in
    select * from (values
      ('first_conversation','Primeira conversa','Você concluiu sua primeira conversa com a IA.',v_conversations>=1),
      ('conversations_10','Dez conversas','10 conversas concluídas. O hábito está pegando.',v_conversations>=10),
      ('conversations_50','Cinquenta conversas','50 conversas concluídas. Isso é compromisso.',v_conversations>=50),
      ('words_25','25 palavras salvas','Seu vocabulário real já tem 25 palavras.',v_words_saved>=25),
      ('words_200','200 palavras salvas','200 palavras do seu uso real salvas.',v_words_saved>=200),
      ('consolidated_50','50 consolidadas','50 palavras já estão na memória de longo prazo.',v_words_consolidated>=50),
      ('streak_3','3 dias seguidos','Três dias de prática consecutivos.',coalesce(v_user.current_streak,0)>=3),
      ('streak_7','Uma semana inteira','7 dias seguidos de prática.',coalesce(v_user.current_streak,0)>=7),
      ('streak_30','Um mês de constância','30 dias seguidos. Disciplina de quem veio para ficar.',coalesce(v_user.current_streak,0)>=30),
      ('training_score_90','Treino impecável','90% de acerto ou mais em um treino de cards.',v_best_score>=90),
      ('new_words_25','25 palavras aprendidas','25 palavras dominadas nas sessões de palavras novas.',v_new_words>=25),
      ('senses_5','Cinco novos sentidos','Você registrou 5 significados novos para palavras que já conhecia.',v_senses>=5),
      ('simulation_first','Primeira simulação','Você enfrentou sua primeira simulação de situação real.',v_started_simulation),
      ('focus_practice','No alvo','Praticou um foco recomendado pela IA.',v_used_focus),
      ('comeback','De volta ao jogo','Voltou a praticar depois de uma pausa.',v_conversations>=1 and v_days_since>=7)
    ) a(key,title,description,eligible) where eligible
  loop
    insert into public.engagement_achievements(user_id,achievement_key,payload)
      values(v_user_id,v_achievement.key,jsonb_build_object('completion_id',p_client_completion_id))
      on conflict(user_id,achievement_key) do nothing;
    get diagnostics v_achievement_inserted = row_count;
    if v_achievement_inserted=1 then
      v_xp_delta:=v_xp_delta+25;
      v_unlocked:=v_unlocked||jsonb_build_array(jsonb_build_object('key',v_achievement.key,'title',v_achievement.title,'description',v_achievement.description));
      insert into public.app_events(user_id,event_name,payload) values
        (v_user_id,'achievement_unlocked',jsonb_build_object('achievement_key',v_achievement.key,'completion_id',p_client_completion_id,'effect_key','achievement:'||v_achievement.key)),
        (v_user_id,'xp_awarded',jsonb_build_object('amount',25,'reason','achievement:'||v_achievement.key,'key','achievement:'||v_achievement.key,'completion_id',p_client_completion_id,'effect_key','achievement_xp:'||v_achievement.key))
        on conflict do nothing;
    end if;
  end loop;
  v_result:=jsonb_set(v_result,'{achievementsUnlocked}',v_unlocked);

  -- Same local-day summary and deterministic six-item catalog as buildDailyQuests.
  select count(*)::integer,coalesce(sum(duration_seconds),0)::integer into v_conversations_today,v_conversation_seconds
    from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id and status='completed'
      and (coalesce(ended_at,started_at) at time zone v_timezone)::date=v_day;
  select count(*)::integer + 1,greatest(coalesce(max(score),0)::integer,v_score),
         coalesce(sum(duration_seconds),0)::integer + v_duration
    into v_flashcards_today,v_best_today,v_flashcard_seconds from public.practice_sessions
   where user_id=v_user_id and language_profile_id=p_language_profile_id and status='completed' and type<>'new_words'
     and (coalesce(ended_at,started_at) at time zone v_timezone)::date=v_day;
  select coalesce(sum(selected_word_count),0)::integer,coalesce(sum(duration_seconds),0)::integer
    into v_new_words_today,v_new_words_seconds from public.practice_sessions
   where user_id=v_user_id and language_profile_id=p_language_profile_id and status='completed' and type='new_words'
     and (coalesce(ended_at,started_at) at time zone v_timezone)::date=v_day;
  v_minutes_today:=round((coalesce(v_conversation_seconds,0)+coalesce(v_flashcard_seconds,0)+coalesce(v_new_words_seconds,0))/60.0)::integer;
  select coalesce(sum(case when public.flashcard_safe_json(focus)->>'queueKind'='daily'
    then greatest(0,coalesce((public.flashcard_safe_json(focus)->>'newCardsIntroduced')::integer,0)) else 0 end),0)::integer
    into v_introduced_today from public.practice_sessions where user_id=v_user_id and language_profile_id=p_language_profile_id
      and type='flashcards' and status in('active','completed')
      and (coalesce(started_at,created_at) at time zone v_timezone)::date=v_day;
  select count(*) filter(where last_reviewed_at is not null and review_due_at<=v_day_end)::integer,
         count(*) filter(where last_reviewed_at is null)::integer
    into v_due_today,v_new_available from public.words
   where user_id=v_user_id and language_profile_id=p_language_profile_id;
  v_queue_count:=least(30,coalesce(v_due_today,0)+least(coalesce(v_new_available,0),greatest(0,coalesce(v_user.daily_new_cards_quota,10)-v_introduced_today)));
  v_quest_keys:=coalesce(v_user.quest_xp_keys,'[]'::jsonb);
  v_quest_total:=0;
  for v_quest in
    select * from (select q.*,public.flashcard_rules_hash(v_user_id::text||':'||v_day::text||':'||q.key) sort_key
      from (values
        ('finish_conversation',10,v_conversations_today>=1),
        ('finish_training',10,v_flashcards_today>=1),
        ('sharp_training',15,v_best_today>=80),
        ('learn_words',10,v_new_words_today>=3),
        ('practice_minutes',15,v_minutes_today>=15),
        ('clear_queue',15,v_queue_count=0 and v_flashcards_today>0)
      ) q(key,amount,complete) order by sort_key,key limit 3) selected where complete
  loop
    v_quest_key:=v_quest.key||':'||v_day::text;
    if not (v_quest_keys ? v_quest_key) then
      v_quest_keys:=v_quest_keys||jsonb_build_array(v_quest_key);
      v_quest_total:=v_quest_total+v_quest.amount;
    end if;
  end loop;
  v_xp_delta := v_xp_delta + v_quest_total;
  update public.users set xp_total = coalesce(xp_total, 0) + v_xp_delta,
    quest_xp_keys = (select coalesce(jsonb_agg(value), '[]'::jsonb) from (
      select value from jsonb_array_elements(v_quest_keys) with ordinality order by ordinality desc limit 400
    ) recent) where id = v_user_id;

  insert into public.app_events (user_id, event_name, payload) values
    (v_user_id, 'xp_awarded', jsonb_build_object('amount', 15, 'reason', 'flashcards', 'key', 'flashcards:' || v_session.id::text, 'completion_id', p_client_completion_id, 'effect_key', 'base_xp')) on conflict do nothing;
  if v_quest_total > 0 then
    insert into public.app_events (user_id, event_name, payload) values
      (v_user_id, 'xp_awarded', jsonb_build_object('amount',v_quest_total,'reason','quests','completion_id',p_client_completion_id,'effect_key','quest_xp')) on conflict do nothing;
  end if;
  insert into public.app_events (user_id, event_name, payload) values
    (v_user_id, 'flashcard_practice_completed', jsonb_build_object('session_id',v_session.id,'score',v_score,'completion_id',p_client_completion_id,'effect_key','completion_event')) on conflict do nothing;

  if session_user='postgres' and current_setting('app.flashcard_test_mode',true)='on'
    and exists(select 1 from public.flashcard_test_faults f where f.session_id=v_session.id
    and f.user_id=v_user_id and f.stage='after_effects') then
    raise exception 'flashcard_test_fault_after_effects' using errcode='P0001';
  end if;

  begin v_focus := coalesce(nullif(v_session.focus, ''), '{}')::jsonb;
  exception when others then v_focus := '{}'::jsonb; end;
  update public.flashcard_completion_effects set result = v_result, state = 'effects_completed', completed_at = v_now, updated_at = v_now where session_id = v_session.id;
  update public.practice_sessions set focus = (v_focus || jsonb_build_object('completionId',p_client_completion_id,'result',v_result,'completed',true,'effectsState','effects_completed'))::text,
    status = 'completed', ended_at = v_now, duration_seconds = v_duration,
    presentation_count = v_attempt_count, correct_count = v_correct, incorrect_count = v_attempt_count - v_correct,
    score = v_score, updated_at = v_now where id = v_session.id;
  return jsonb_build_object('status', 'effects_completed', 'result', v_result);
end;
$$;

alter function public.claim_flashcard_session_operation(text, uuid, text, text) owner to postgres;
alter function public.record_new_words_attempt_durable(jsonb) owner to postgres;
revoke all on function public.record_new_words_attempt_durable(jsonb) from public,anon,authenticated;
grant execute on function public.record_new_words_attempt_durable(jsonb) to authenticated;
alter function public.mark_new_words_attempt_reviewed(text,boolean,text) owner to postgres;
revoke all on function public.mark_new_words_attempt_reviewed(text,boolean,text) from public,anon,authenticated;
revoke all on function public.claim_flashcard_session_operation(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_flashcard_session_operation(text, uuid, text, text) to authenticated;
alter function public.record_flashcard_attempt(text, uuid, text, text, integer, text, text, text, boolean, boolean, boolean, integer, integer, boolean, boolean) owner to postgres;
revoke all on function public.record_flashcard_attempt(text, uuid, text, text, integer, text, text, text, boolean, boolean, boolean, integer, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.record_flashcard_attempt(text, uuid, text, text, integer, text, text, text, boolean, boolean, boolean, integer, integer, boolean, boolean) to authenticated;
revoke all on function public.flashcard_rules_hash(text) from public, anon, authenticated;
revoke all on function public.flashcard_safe_json(text) from public, anon, authenticated;
revoke all on function public.flashcard_normalize_answer(text) from public, anon, authenticated;
revoke all on function public.flashcard_strip_diacritics(text) from public, anon, authenticated;
revoke all on function public.flashcard_without_article(text) from public, anon, authenticated;
revoke all on function public.flashcard_expected_next(uuid) from public, anon, authenticated;
revoke all on function public.flashcard_adaptive_review(jsonb,jsonb,timestamptz,text,text) from public, anon, authenticated;
revoke all on function public.flashcard_apply_attempt_review(uuid) from public, anon, authenticated;
alter function public.release_flashcard_session_operation(text, uuid, text) owner to postgres;
revoke all on function public.release_flashcard_session_operation(text, uuid, text) from public, anon, authenticated;
grant execute on function public.release_flashcard_session_operation(text, uuid, text) to authenticated;
alter function public.undo_flashcard_attempt_durable(text, uuid, text) owner to postgres;
revoke all on function public.undo_flashcard_attempt_durable(text, uuid, text) from public, anon, authenticated;
grant execute on function public.undo_flashcard_attempt_durable(text, uuid, text) to authenticated;
alter function public.complete_flashcard_practice_durable(text, uuid, text) owner to postgres;
revoke all on function public.complete_flashcard_practice_durable(text, uuid, text) from public, anon, authenticated;
grant execute on function public.complete_flashcard_practice_durable(text, uuid, text) to authenticated;
