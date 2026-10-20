-- Persist adoption with word creation; NULL never implies a new adoption.
alter table public.words add column if not exists vocabulary_adopted_from_conversation_id uuid references public.conversations(id) on delete set null;
alter table public.words add column if not exists vocabulary_adoption_feedback_applied_at timestamptz;
create index if not exists words_pending_vocabulary_adoption on public.words(vocabulary_adopted_from_conversation_id)
  where vocabulary_adoption_feedback_applied_at is null and vocabulary_adopted_from_conversation_id is not null;

create or replace function public.apply_vocabulary_adoptions_to_feedback(p_conversation_id uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid;
  v_timezone text;
  v_conversation public.conversations%rowtype;
  v_ids uuid[];
  v_count integer;
  v_feedback_id uuid;
  v_day date;
begin
  select id, coalesce(nullif(timezone,''), 'America/Sao_Paulo') into v_user, v_timezone
    from public.users where auth_user_id=auth.uid();
  if v_user is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select * into v_conversation from public.conversations
    where id=p_conversation_id and user_id=v_user and status='completed';
  if not found or not exists (select 1 from public.language_profiles
      where id=v_conversation.language_profile_id and user_id=v_user) then
    raise exception 'completed_conversation_not_found' using errcode='42501';
  end if;
  -- Lock in a stable order; competing retries recheck the pending condition
  -- after the first transaction commits. Usage must have committed first.
  select array_agg(id) into v_ids from (
    select w.id from public.words w where w.user_id=v_user
      and w.language_profile_id=v_conversation.language_profile_id
      and w.vocabulary_adopted_from_conversation_id=p_conversation_id
      and w.vocabulary_adoption_feedback_applied_at is null
      and exists (select 1 from public.word_usage_summaries u where u.word_id=w.id
        and u.conversation_id=p_conversation_id and u.user_id=v_user)
    order by w.id for update of w
  ) pending;
  v_count := coalesce(array_length(v_ids,1),0);
  if v_count=0 then return 0; end if;
  begin
    v_day := (coalesce(v_conversation.ended_at,v_conversation.started_at) at time zone v_timezone)::date;
  exception when invalid_parameter_value then
    v_timezone := 'America/Sao_Paulo';
    v_day := (coalesce(v_conversation.ended_at,v_conversation.started_at) at time zone v_timezone)::date;
  end;
  select id into v_feedback_id from public.daily_feedbacks
    where user_id=v_user and language_profile_id=v_conversation.language_profile_id
      and (case when (date at time zone 'UTC')::time='00:00:00'::time
        then (date at time zone 'UTC')::date else (date at time zone v_timezone)::date end)=v_day
    order by id limit 1 for update;
  if v_feedback_id is null then raise exception 'daily_feedback_not_ready' using errcode='P0002'; end if;
  update public.daily_feedbacks set new_words_count=coalesce(new_words_count,0)+v_count where id=v_feedback_id;
  update public.words set vocabulary_adoption_feedback_applied_at=now() where id=any(v_ids);
  return v_count;
end $$;
revoke all on function public.apply_vocabulary_adoptions_to_feedback(uuid) from public, anon;
grant execute on function public.apply_vocabulary_adoptions_to_feedback(uuid) to authenticated;
