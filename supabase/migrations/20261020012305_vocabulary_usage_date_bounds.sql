-- Preserve occurrence date bounds on future reconciliations; no historical backfill.
-- Replace the old signature atomically to avoid ambiguous PostgREST overloads.
begin;
drop function public.record_vocabulary_usage_durable(uuid, uuid, jsonb, integer, integer, integer, timestamptz, uuid, integer, jsonb);
create or replace function public.record_vocabulary_usage_durable(
  p_word_id uuid, p_conversation_id uuid, p_forms jsonb,
  p_observed integer, p_correct integer, p_corrections integer, p_used_at timestamptz,
  p_sense_id uuid default null, p_sense_uses integer default 0, p_occurrences jsonb default null,
  p_first_used_at timestamptz default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid;
  v_word public.words%rowtype;
  v_conversation public.conversations%rowtype;
  v_summary public.word_usage_summaries%rowtype;
  v_key text;
  v_old_correct integer;
  v_correct integer;
  v_sense_old integer;
  v_sense_new integer;
  v_senses jsonb;
  v_forms jsonb;
  v_occurrences jsonb;
  v_occurrence jsonb;
  v_previous_occurrence jsonb;
  v_occurrence_id text;
  v_parts jsonb;
  v_observed integer;
  v_occurrence_correct integer;
begin
  select id into v_user from public.users where auth_user_id = auth.uid();
  if v_user is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  if p_observed is null or p_correct is null or p_corrections is null or p_sense_uses is null
    or p_observed < 0 or p_correct < 0 or p_correct > p_observed or p_corrections < 0
    or p_sense_uses < 0 or p_sense_uses > p_correct or p_used_at is null
    or (p_first_used_at is not null and p_first_used_at > p_used_at)
    or jsonb_typeof(p_forms) is distinct from 'array'
    or exists (select 1 from jsonb_array_elements(p_forms) as e(value) where jsonb_typeof(value) <> 'string') then
    raise exception 'invalid_vocabulary_usage' using errcode = '22023';
  end if;
  -- All concurrent credits for this word serialize here, even across conversations.
  select * into v_word from public.words where id = p_word_id and user_id = v_user for update;
  if not found then raise exception 'word_not_found' using errcode = '42501'; end if;
  select * into v_conversation from public.conversations
    where id = p_conversation_id and user_id = v_user
      and language_profile_id = v_word.language_profile_id;
  if not found or not exists (select 1 from public.language_profiles
      where id = v_word.language_profile_id and user_id = v_user) then
    raise exception 'conversation_scope_mismatch' using errcode = '42501';
  end if;
  if p_sense_id is not null then
    perform 1 from public.word_senses where id = p_sense_id and word_id = p_word_id and user_id = v_user for update;
    if not found then raise exception 'sense_scope_mismatch' using errcode = '42501'; end if;
  elsif p_sense_uses <> 0 then raise exception 'sense_required' using errcode = '22023';
  end if;
  -- JSON.stringify([wordId, conversationId]), matching historical usage keys.
  v_key := '["' || p_word_id::text || '","' || p_conversation_id::text || '"]';
  select * into v_summary from public.word_usage_summaries where usage_key = v_key for update;
  if found and (v_summary.user_id is distinct from v_user or v_summary.word_id is distinct from p_word_id
      or v_summary.conversation_id is distinct from p_conversation_id) then
    raise exception 'usage_scope_mismatch' using errcode = '42501';
  end if;
  v_old_correct := coalesce(v_summary.correct_use_count, 0);
  v_correct := greatest(v_old_correct, p_correct);
  v_observed := greatest(coalesce(v_summary.observed_count, 0), p_observed);
  v_occurrences := coalesce(v_summary.credited_occurrences, '{}'::jsonb);
  if p_occurrences is not null then
    if jsonb_typeof(p_occurrences) <> 'array' then raise exception 'invalid_occurrences' using errcode='22023'; end if;
    for v_occurrence in select value from jsonb_array_elements(p_occurrences) loop
      v_occurrence_id := v_occurrence ->> 'id';
      if left(v_occurrence_id, 4) is distinct from 'occ:' or jsonb_typeof(v_occurrence -> 'correct') is distinct from 'boolean' then
        raise exception 'invalid_occurrence' using errcode='22023';
      end if;
      v_parts := substring(v_occurrence_id from 5)::jsonb;
      if jsonb_typeof(v_parts) <> 'array' or jsonb_array_length(v_parts) <> 4 or v_parts ->> 1 is distinct from 'user'
        or not exists (select 1 from public.messages where id::text=v_parts ->> 0 and conversation_id=p_conversation_id and user_id=v_user and role='user')
        or nullif(v_occurrence ->> 'senseId', '')::uuid is distinct from p_sense_id then
        raise exception 'occurrence_scope_mismatch' using errcode='42501';
      end if;
      v_previous_occurrence := v_occurrences -> v_occurrence_id;
      if v_previous_occurrence is not null and (
          v_previous_occurrence -> 'correct' is distinct from v_occurrence -> 'correct'
          or (v_previous_occurrence ->> 'senseId' is not null and v_previous_occurrence ->> 'senseId' is distinct from v_occurrence ->> 'senseId' and p_sense_id is not null)) then
        raise exception 'occurrence_credit_conflict' using errcode='23505';
      end if;
      -- Automatic known-word recording never clears a manually resolved sense.
      if v_previous_occurrence ->> 'senseId' is not null and p_sense_id is null then
        v_occurrence := v_previous_occurrence;
      end if;
      v_occurrences := jsonb_set(v_occurrences, array[v_occurrence_id], v_occurrence);
    end loop;
    select count(*)::integer, count(*) filter (where (value ->> 'correct')::boolean)::integer
      into v_observed, v_occurrence_correct from jsonb_each(v_occurrences);
    -- Historical summaries have counts without occurrence identities. Retain
    -- their baseline conservatively while learning identities on subsequent saves.
    v_observed := greatest(coalesce(v_summary.observed_count, 0), v_observed);
    v_correct := greatest(v_old_correct, v_occurrence_correct);
  end if;
  v_senses := coalesce(v_summary.sense_uses, '{}'::jsonb);
  if p_sense_id is not null then
    -- Historical saves may already have credited this sense. Preserve those
    -- counts conservatively; new known-only summaries use {} and credit later.
    v_sense_old := coalesce((v_senses ->> p_sense_id::text)::integer,
      case when v_summary.id is not null and v_summary.sense_uses is null then v_old_correct else 0 end);
    if p_occurrences is null then
      v_sense_new := greatest(v_sense_old, p_sense_uses);
    else
      select greatest(v_sense_old, count(*)::integer) into v_sense_new from jsonb_each(v_occurrences)
        where value ->> 'senseId' = p_sense_id::text and (value ->> 'correct')::boolean;
    end if;
    update public.word_senses set total_uses = coalesce(total_uses, 0) + v_sense_new - v_sense_old where id = p_sense_id;
    v_senses := jsonb_set(v_senses, array[p_sense_id::text], to_jsonb(v_sense_new));
  end if;
  select coalesce(jsonb_agg(f order by f), '[]'::jsonb) into v_forms from
    (select distinct jsonb_array_elements_text(coalesce(v_word.forms_json, '[]'::jsonb) || p_forms) f) forms;
  update public.words set total_uses = coalesce(total_uses, 0) + v_correct - v_old_correct,
    forms_json = v_forms,
    last_used_at = case when p_correct > 0 then greatest(last_used_at, p_used_at) else last_used_at end
    where id = p_word_id;
  if v_summary.id is null then
    insert into public.word_usage_summaries
      ("Name", user_id, usage_key, word_id, conversation_id, forms_json, observed_count,
       correct_use_count, correction_count, first_used_at, last_used_at, sense_uses, credited_occurrences)
    values (coalesce(p_forms ->> 0, v_word.lemma), v_user, v_key, p_word_id, p_conversation_id,
      p_forms, v_observed, v_correct, p_corrections, coalesce(p_first_used_at, p_used_at), p_used_at, v_senses, v_occurrences) returning * into v_summary;
  else
    if v_summary.sense_uses is null and p_sense_id is null then v_senses := null; end if;
    update public.word_usage_summaries set
      forms_json = (select coalesce(jsonb_agg(f order by f), '[]'::jsonb) from
        (select distinct jsonb_array_elements_text(coalesce(v_summary.forms_json, '[]'::jsonb) || p_forms) f) forms),
      observed_count = v_observed,
      correct_use_count = v_correct, correction_count = greatest(coalesce(v_summary.correction_count, 0), p_corrections),
      first_used_at = least(v_summary.first_used_at, coalesce(p_first_used_at, p_used_at)),
      last_used_at = greatest(v_summary.last_used_at, p_used_at), sense_uses = v_senses, credited_occurrences = v_occurrences
      where id = v_summary.id returning * into v_summary;
  end if;
  return to_jsonb(v_summary);
end $$;
revoke all on function public.record_vocabulary_usage_durable(uuid, uuid, jsonb, integer, integer, integer, timestamptz, uuid, integer, jsonb, timestamptz) from public, anon;
grant execute on function public.record_vocabulary_usage_durable(uuid, uuid, jsonb, integer, integer, integer, timestamptz, uuid, integer, jsonb, timestamptz) to authenticated;

notify pgrst, 'reload schema';
commit;
