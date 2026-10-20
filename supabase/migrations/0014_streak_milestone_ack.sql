-- Idempotent, tenant-scoped acknowledgment for streak milestone celebrations.
-- The old users.milestone_seen value had no profile identity. Attribute it only
-- to the user's active profile at migration time; never fan it out to every
-- profile, which would suppress milestones in unrelated learning histories.
insert into public.app_events(legacy_id,user_id,event_name,payload)
select
  'streak_milestone_legacy_backfill:'||u.id::text||':'||p.id::text||':'||milestone.value::text,
  u.id,
  'streak_milestone_acknowledged',
  jsonb_build_object(
    'language_profile_id',p.id,
    'day',to_char(clock_timestamp() at time zone coalesce(nullif(u.timezone,''),'America/Sao_Paulo'),'YYYY-MM-DD'),
    'streak',milestone.value,
    'source','legacy_backfill'
  )
from public.users u
join public.language_profiles p on p.id=u.active_language_id and p.user_id=u.id
cross join lateral unnest(array[3,7,14,30,60,100,180,365]) as milestone(value)
where milestone.value <= coalesce(u.milestone_seen,0)
on conflict(legacy_id) do nothing;

create or replace function public.ack_streak_milestone(
  p_language_profile_id uuid,
  p_milestone integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_user public.users%rowtype;
  v_day text;
  v_event_id uuid;
begin
  if v_user_id is null then raise exception 'authentication required' using errcode='42501'; end if;
  select * into v_user from public.users where id=v_user_id for update;
  if not found then raise exception 'user not found' using errcode='P0002'; end if;
  if not exists(select 1 from public.language_profiles where id=p_language_profile_id and user_id=v_user_id) then
    raise exception 'profile not found' using errcode='P0002';
  end if;
  if p_milestone not in (3,7,14,30,60,100,180,365) or p_milestone > coalesce(v_user.current_streak,0) then
    raise exception 'invalid milestone' using errcode='22023';
  end if;
  v_day := to_char(clock_timestamp() at time zone coalesce(nullif(v_user.timezone,''),'America/Sao_Paulo'),'YYYY-MM-DD');
  insert into public.app_events(legacy_id,user_id,event_name,payload)
  values('streak_milestone:'||v_user_id::text||':'||p_language_profile_id::text||':'||v_day||':'||p_milestone::text,
    v_user_id,'streak_milestone_acknowledged',jsonb_build_object('language_profile_id',p_language_profile_id,'day',v_day,'streak',p_milestone))
  on conflict(legacy_id) do nothing returning id into v_event_id;
  return jsonb_build_object('status',case when v_event_id is null then 'already_acknowledged' else 'acknowledged' end,'milestone',p_milestone,'day',v_day);
end;
$$;

alter function public.ack_streak_milestone(uuid,integer) owner to postgres;
revoke all on function public.ack_streak_milestone(uuid,integer) from public, anon;
grant execute on function public.ack_streak_milestone(uuid,integer) to authenticated;
