-- Atomic, tenant-scoped deletion for the active language history. Private
-- flashcard tables remain inaccessible to direct authenticated DML.
create or replace function public.delete_learning_history_durable(
  p_language_profile_id uuid,
  p_confirmation_token text,
  p_confirmation_phrase text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_challenge_id uuid;
  v_count integer;
  v_deleted jsonb := '{}'::jsonb;
begin
  if v_user_id is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_confirmation_phrase <> 'LIMPAR HISTORICO' then
    raise exception 'invalid confirmation phrase' using errcode='22023';
  end if;
  if coalesce(p_confirmation_token,'') = '' then
    raise exception 'confirmation required' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.language_profiles
    where id=p_language_profile_id and user_id=v_user_id
  ) then raise exception 'profile not found' using errcode='P0002'; end if;

  select id into v_challenge_id
  from public.app_events
  where user_id=v_user_id
    and event_name='learning_history_delete_challenge'
    and payload->>'token'=p_confirmation_token
    and payload->>'scope'='learning_history'
    and payload->>'language_profile_id'=p_language_profile_id::text
    and coalesce(payload->>'expiresAt','') ~ '^[0-9]{10,16}$'
    and (payload->>'expiresAt')::numeric > extract(epoch from clock_timestamp()) * 1000
  order by created_at desc, id desc
  limit 1
  for update;
  if v_challenge_id is null then
    raise exception 'confirmation expired or invalid' using errcode='22023';
  end if;

  -- Events must be scoped while their referenced rows still exist.
  delete from public.app_events e
  where e.user_id=v_user_id and (
    e.id=v_challenge_id
    or e.payload->>'language_profile_id'=p_language_profile_id::text
    or (
      not (e.payload ? 'language_profile_id') and (
        e.payload->>'conversation_id' in (select id::text from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id)
        or e.payload->>'topic_id' in (select id::text from public.topics where user_id=v_user_id and language_profile_id=p_language_profile_id)
        or e.payload->>'word_id' in (select id::text from public.words where user_id=v_user_id and language_profile_id=p_language_profile_id)
        or e.payload->>'daily_feedback_id' in (select id::text from public.daily_feedbacks where user_id=v_user_id and language_profile_id=p_language_profile_id)
        or (
          jsonb_typeof(e.payload->'word_ids')='array' and exists (
            select 1 from jsonb_array_elements_text(e.payload->'word_ids') item
            where item.value in (select id::text from public.words where user_id=v_user_id and language_profile_id=p_language_profile_id)
          )
        )
      )
    )
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('appEvents',v_count);

  delete from public.flashcard_attempts a
  where a.user_id=v_user_id and (
    a.practice_session_id in (select id from public.practice_sessions where user_id=v_user_id and language_profile_id=p_language_profile_id)
    or a.flashcard_id in (
      select f.id from public.flashcards f
      join public.practice_sessions ps on ps.id=f.practice_session_id
      where f.user_id=v_user_id and ps.user_id=v_user_id and ps.language_profile_id=p_language_profile_id
    )
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('flashcardAttempts',v_count);

  delete from public.flashcards f
  where f.user_id=v_user_id and f.practice_session_id in (
    select id from public.practice_sessions where user_id=v_user_id and language_profile_id=p_language_profile_id
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('flashcards',v_count);

  delete from public.word_senses s
  where s.user_id=v_user_id and s.word_id in (
    select id from public.words where user_id=v_user_id and language_profile_id=p_language_profile_id
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('wordSenses',v_count);

  delete from public.word_occurrences o
  where o.user_id=v_user_id and (
    o.word_id in (select id from public.words where user_id=v_user_id and language_profile_id=p_language_profile_id)
    or o.conversation_id in (select id from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id)
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('wordOccurrences',v_count);

  delete from public.word_usage_summaries s
  where s.user_id=v_user_id and (
    s.word_id in (select id from public.words where user_id=v_user_id and language_profile_id=p_language_profile_id)
    or s.conversation_id in (select id from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id)
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('wordUsageSummaries',v_count);

  delete from public.corrections c
  where c.user_id=v_user_id and (
    c.conversation_id in (select id from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id)
    or c.message_id in (
      select m.id from public.messages m
      where m.user_id=v_user_id and m.conversation_id in (
        select id from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id
      )
    )
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('corrections',v_count);

  delete from public.messages m
  where m.user_id=v_user_id and m.conversation_id in (
    select id from public.conversations where user_id=v_user_id and language_profile_id=p_language_profile_id
  );
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('messages',v_count);

  delete from public.practice_sessions
  where user_id=v_user_id and language_profile_id=p_language_profile_id;
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('practiceSessions',v_count);

  delete from public.conversations
  where user_id=v_user_id and language_profile_id=p_language_profile_id;
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('conversations',v_count);

  delete from public.daily_feedbacks
  where user_id=v_user_id and language_profile_id=p_language_profile_id;
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('dailyFeedbacks',v_count);

  delete from public.words
  where user_id=v_user_id and language_profile_id=p_language_profile_id;
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('words',v_count);

  delete from public.topics
  where user_id=v_user_id and language_profile_id=p_language_profile_id;
  get diagnostics v_count = row_count;
  v_deleted := v_deleted || jsonb_build_object('topics',v_count);

  insert into public.app_events(user_id,event_name,payload)
  values(v_user_id,'learning_history_deleted',jsonb_build_object(
    'deleted',v_deleted,
    'scope','learning_history',
    'language_profile_id',p_language_profile_id
  ));

  return jsonb_build_object(
    'deleted',v_deleted,
    'preserved',jsonb_build_array('user_profile','language_preferences','other_language_profiles','connection_settings')
  );
end;
$$;

alter function public.delete_learning_history_durable(uuid,text,text) owner to postgres;
revoke all on function public.delete_learning_history_durable(uuid,text,text) from public, anon;
grant execute on function public.delete_learning_history_durable(uuid,text,text) to authenticated;
