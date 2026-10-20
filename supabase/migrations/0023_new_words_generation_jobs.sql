-- Durable claim for generation started by after() or resumed by status polling.
create table public.new_words_generation_jobs (
  session_id uuid primary key references public.practice_sessions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  stage text not null default 'queued' check (stage in ('queued','generating','persisting','active','failed')),
  attempts integer not null default 0 check (attempts between 0 and 2),
  lease_id uuid,
  leased_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.new_words_generation_jobs enable row level security;
revoke all on public.new_words_generation_jobs from public,anon,authenticated;

create function public.enqueue_new_words_generation_job() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.type='new_words' and new.status='preparing' then
    insert into public.new_words_generation_jobs(session_id,user_id,language_profile_id)
    values(new.id,new.user_id,new.language_profile_id);
  end if;
  return new;
end; $$;
create trigger enqueue_new_words_generation_job after insert on public.practice_sessions
for each row execute function public.enqueue_new_words_generation_job();

create function public.claim_new_words_generation_job(p_session_id uuid,p_language_profile_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid:=public.current_user_id(); v_job public.new_words_generation_jobs%rowtype;
  v_lease uuid:=gen_random_uuid();
begin
  perform 1 from public.practice_sessions where id=p_session_id and user_id=v_user_id
    and language_profile_id=p_language_profile_id and type='new_words' and status='preparing' for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  insert into public.new_words_generation_jobs(session_id,user_id,language_profile_id)
  values(p_session_id,v_user_id,p_language_profile_id) on conflict do nothing;
  select * into v_job from public.new_words_generation_jobs where session_id=p_session_id for update;
  if v_job.leased_until>clock_timestamp() then return jsonb_build_object('status','busy','stage',v_job.stage); end if;
  if v_job.attempts>=2 or (v_job.attempts>0 and exists(
    select 1 from public.flashcards where practice_session_id=p_session_id)) then
    update public.new_words_generation_jobs set stage='failed',lease_id=null,leased_until=null,updated_at=clock_timestamp()
      where session_id=p_session_id;
    update public.practice_sessions set status='failed',updated_at=clock_timestamp() where id=p_session_id;
    return jsonb_build_object('status','failed');
  end if;
  update public.new_words_generation_jobs set stage='generating',attempts=attempts+1,
    lease_id=v_lease,leased_until=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp()
    where session_id=p_session_id;
  return jsonb_build_object('status','claimed','leaseId',v_lease);
end; $$;

create function public.set_new_words_generation_stage(p_session_id uuid,p_language_profile_id uuid,
  p_lease_id uuid,p_stage text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_stage not in ('persisting','active','failed') then return false; end if;
  update public.new_words_generation_jobs j set stage=p_stage,
    lease_id=case when p_stage='persisting' then lease_id else null end,
    leased_until=case when p_stage='persisting' then clock_timestamp()+interval '2 minutes' else null end,
    updated_at=clock_timestamp()
  where j.session_id=p_session_id and j.user_id=public.current_user_id()
    and j.language_profile_id=p_language_profile_id and j.lease_id=p_lease_id
    and ((p_stage='persisting' and exists(select 1 from public.practice_sessions s
      where s.id=p_session_id and s.status='preparing'))
      or (p_stage='active' and exists(select 1 from public.practice_sessions s
        where s.id=p_session_id and s.status='active'))
      or (p_stage='failed' and exists(select 1 from public.practice_sessions s
        where s.id=p_session_id and s.status in ('failed','abandoned'))));
  return found;
end; $$;

create function public.get_new_words_generation_stage(p_session_id uuid,p_language_profile_id uuid)
returns text language sql security definer set search_path=pg_catalog,public as $$
  select j.stage from public.new_words_generation_jobs j join public.practice_sessions s
    on s.id=j.session_id and s.user_id=j.user_id and s.language_profile_id=j.language_profile_id
  where j.session_id=p_session_id and j.user_id=public.current_user_id()
    and j.language_profile_id=p_language_profile_id;
$$;
alter function public.enqueue_new_words_generation_job() owner to postgres;
alter function public.claim_new_words_generation_job(uuid,uuid) owner to postgres;
alter function public.set_new_words_generation_stage(uuid,uuid,uuid,text) owner to postgres;
alter function public.get_new_words_generation_stage(uuid,uuid) owner to postgres;
revoke all on function public.claim_new_words_generation_job(uuid,uuid) from public,anon,authenticated;
revoke all on function public.set_new_words_generation_stage(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.get_new_words_generation_stage(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_new_words_generation_job(uuid,uuid) to authenticated;
grant execute on function public.set_new_words_generation_stage(uuid,uuid,uuid,text) to authenticated;
grant execute on function public.get_new_words_generation_stage(uuid,uuid) to authenticated;
