-- New entry point only. No historical rows, tables, policies or existing
-- function signatures change. All credits use the existing durable function.
begin;
create or replace function public.record_known_vocabulary_usage_batch(
  p_conversation_id uuid, p_items jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid;
  v_item jsonb;
  v_rows jsonb := '[]'::jsonb;
begin
  select id into v_user from public.users where auth_user_id = auth.uid();
  if v_user is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  if not exists (select 1 from public.conversations where id = p_conversation_id and user_id = v_user) then
    raise exception 'conversation_scope_mismatch' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid_vocabulary_batch' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 or exists (
    select 1 from jsonb_array_elements(p_items) e(value)
    where jsonb_typeof(value) is distinct from 'object' or value ->> 'wordId' is null
      or jsonb_typeof(value -> 'occurrences') is distinct from 'array'
      or value ? 'senseId' or value ? 'desiredSenseUses'
  ) or (select count(*) <> count(distinct value ->> 'wordId') from jsonb_array_elements(p_items)) then
    raise exception 'invalid_vocabulary_batch' using errcode = '22023';
  end if;
  -- Deterministic word lock order avoids deadlocks between overlapping batches.
  for v_item in select value from jsonb_array_elements(p_items) order by value ->> 'wordId' loop
    v_rows := v_rows || jsonb_build_array(public.record_vocabulary_usage_durable(
      p_word_id := (v_item ->> 'wordId')::uuid, p_conversation_id := p_conversation_id,
      p_forms := v_item -> 'forms', p_observed := (v_item ->> 'observedCount')::integer,
      p_correct := (v_item ->> 'correctUseCount')::integer,
      p_corrections := (v_item ->> 'correctionCount')::integer,
      p_used_at := (v_item ->> 'usedAt')::timestamptz,
      p_first_used_at := (v_item ->> 'firstUsedAt')::timestamptz,
      p_sense_id := null, p_sense_uses := 0, p_occurrences := v_item -> 'occurrences'
    ));
  end loop;
  return v_rows;
end $$;
revoke all on function public.record_known_vocabulary_usage_batch(uuid, jsonb) from public, anon;
grant execute on function public.record_known_vocabulary_usage_batch(uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
