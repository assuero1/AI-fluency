begin;

-- One cumulative checkpoint per screen mount: retries and out-of-order saves
-- take max(), never add the same time twice. No direct client table access.
create table if not exists public.flashcard_practice_time (
  practice_session_id uuid not null references public.practice_sessions(id) on delete cascade,
  segment_id text not null check (length(segment_id) between 1 and 128),
  active_ms bigint not null check (active_ms between 0 and 86400000),
  created_at timestamptz not null default clock_timestamp(),
  primary key (practice_session_id, segment_id)
);
alter table public.flashcard_practice_time enable row level security;
revoke all on public.flashcard_practice_time from anon, authenticated;

create or replace function public.checkpoint_flashcard_practice_time(
  p_session_id uuid, p_segment_id text, p_active_ms bigint
) returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_session public.practice_sessions%rowtype;
begin
  select * into v_session from public.practice_sessions where id = p_session_id for update;
  if not found or v_session.user_id is distinct from public.current_user_id() or v_session.type <> 'flashcards' then
    raise exception 'Session not accessible' using errcode = '42501';
  end if;
  -- A late checkpoint cannot change an already committed result or effects.
  if v_session.status <> 'active' then return; end if;
  if p_segment_id is null or p_segment_id !~ '^[a-zA-Z0-9-]{1,128}$'
     or p_active_ms is null or p_active_ms not between 0 and 86400000 then
    raise exception 'Invalid checkpoint' using errcode = '22023';
  end if;
  insert into public.flashcard_practice_time values (p_session_id, p_segment_id, p_active_ms,
    clock_timestamp() - p_active_ms * interval '1 millisecond')
    on conflict (practice_session_id, segment_id) do update
    set active_ms = greatest(flashcard_practice_time.active_ms, excluded.active_ms);
end;
$$;
revoke all on function public.checkpoint_flashcard_practice_time(uuid,text,bigint) from public, anon;
grant execute on function public.checkpoint_flashcard_practice_time(uuid,text,bigint) to authenticated;

-- Older clients have no lifecycle checkpoints. Preserve short continuous gaps,
-- but replace long gaps with bounded answer time instead of charging the pause.
-- Also covers the part of an old session completed before the first checkpoint.
create or replace function public.flashcard_practice_duration(p_session_id uuid, p_ended_at timestamptz)
returns integer language sql stable security definer set search_path = pg_catalog, public as $$
  with timing as (
    select min(created_at) as first_checkpoint, coalesce(sum(active_ms), 0) as measured_ms
    from public.flashcard_practice_time where practice_session_id = p_session_id
  ), bounds as (
    select coalesce(s.started_at, s.created_at) as start_at,
           least(p_ended_at, coalesce(t.first_checkpoint, p_ended_at)) as end_at, t.measured_ms
    from public.practice_sessions s cross join timing t where s.id = p_session_id
  ), attempts as (
    select a.created_at, a.response_time_ms,
      extract(epoch from (a.created_at - coalesce(lag(a.created_at) over (order by a.created_at,a.id), b.start_at))) as gap
    from public.flashcard_attempts a cross join bounds b
    where a.practice_session_id = p_session_id and a.created_at <= b.end_at
  ), legacy as (
    select coalesce(sum(case when gap <= 120 then greatest(0, gap)
      else least(120, greatest(0, coalesce(response_time_ms,0) / 1000.0)) end),0) as seconds,
      max(created_at) as last_attempt from attempts
  )
  select least(86400, greatest(0, round(b.measured_ms / 1000.0 + l.seconds +
    case when l.last_attempt is not null and extract(epoch from (b.end_at-l.last_attempt)) <= 120
      then greatest(0, extract(epoch from (b.end_at-l.last_attempt))) else 0 end)))::integer
  from bounds b cross join legacy l;
$$;
revoke all on function public.flashcard_practice_duration(uuid,timestamptz) from public, anon, authenticated;

-- Keep the established completion transaction byte-for-byte except its clock.
-- Fail closed if an intervening migration changed the target expression.
do $$
declare
  definition text := pg_get_functiondef('public.complete_flashcard_practice_durable(text,uuid,text)'::regprocedure);
  old_clock text := 'v_duration := least(86400, greatest(0, extract(epoch from (v_now - coalesce(v_session.started_at, v_session.created_at)))::integer));';
  new_clock text := 'v_duration := public.flashcard_practice_duration(v_session.id, v_now);';
begin
  if position(new_clock in definition) > 0 then return; end if;
  if position(old_clock in definition) = 0 then raise exception 'Completion clock expression changed'; end if;
  execute replace(definition, old_clock, new_clock);
end;
$$;
commit;
