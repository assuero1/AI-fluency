-- Terminal status and job state change together, even if the worker dies after
-- activating the session or while reporting an error.
create function public.sync_new_words_generation_job_terminal() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.type='new_words' and old.status='preparing' and new.status in ('active','failed','abandoned') then
    update public.new_words_generation_jobs set
      stage=case when new.status='active' then 'active' else 'failed' end,
      lease_id=null,leased_until=null,updated_at=clock_timestamp()
    where session_id=new.id;
  end if;
  return new;
end; $$;
create trigger sync_new_words_generation_job_terminal after update of status on public.practice_sessions
for each row execute function public.sync_new_words_generation_job_terminal();

create function public.fail_new_words_generation_job(p_session_id uuid,p_language_profile_id uuid,
  p_lease_id uuid,p_reason text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid:=public.current_user_id();
begin
  perform 1 from public.practice_sessions where id=p_session_id and user_id=v_user_id
    and language_profile_id=p_language_profile_id and type='new_words' and status='preparing' for update;
  if not found then return false; end if;
  perform 1 from public.new_words_generation_jobs where session_id=p_session_id and user_id=v_user_id
    and language_profile_id=p_language_profile_id and lease_id=p_lease_id for update;
  if not found then return false; end if;
  update public.practice_sessions set status='failed',
    focus=((case when focus is null or focus='' then '{}'::jsonb else focus::jsonb end)
      || jsonb_build_object('failed',true,'failedReason',left(coalesce(p_reason,'Falha na geração.'),200)))::text,
    updated_at=clock_timestamp() where id=p_session_id;
  return true;
end; $$;
alter function public.sync_new_words_generation_job_terminal() owner to postgres;
alter function public.fail_new_words_generation_job(uuid,uuid,uuid,text) owner to postgres;
revoke all on function public.fail_new_words_generation_job(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.fail_new_words_generation_job(uuid,uuid,uuid,text) to authenticated;
