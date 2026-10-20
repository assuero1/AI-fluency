begin;
alter table public.new_words_content_inventory add column if not exists native_language_code text not null default 'pt-BR' check(native_language_code in ('pt-BR','es','en'));
alter table public.new_words_inventory_jobs add column if not exists native_language_code text not null default 'pt-BR' check(native_language_code in ('pt-BR','es','en'));
alter table public.new_words_generation_jobs add column if not exists native_language_code text not null default 'pt-BR' check(native_language_code in ('pt-BR','es','en'));
alter table public.flashcard_cloze_cache add column if not exists native_language_code text not null default 'pt-BR' check(native_language_code in ('pt-BR','es','en'));
alter table public.new_words_inventory_jobs drop constraint if exists new_words_inventory_jobs_pkey;
alter table public.new_words_inventory_jobs add primary key(user_id,language_profile_id,native_language_code);
drop index if exists public.new_words_inventory_available_lemma_uidx;
create unique index new_words_inventory_available_lemma_uidx on public.new_words_content_inventory(user_id,language_profile_id,native_language_code,lower(lemma)) where reserved_session_id is null;
create index if not exists new_words_inventory_language_available_idx on public.new_words_content_inventory(user_id,language_profile_id,native_language_code,language_code,level,expires_at) where reserved_session_id is null;
create or replace function public.enqueue_new_words_generation_job() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.type='new_words' and new.status='preparing' then
    insert into public.new_words_generation_jobs(session_id,user_id,language_profile_id,native_language_code)
    values(new.id,new.user_id,new.language_profile_id,new.native_language_code);
  end if;
  return new;
end; $$;

create or replace function public.claim_new_words_inventory_build_v2(p_language_profile_id uuid, p_language_code text, p_level text, p_vocabulary_version text, p_native_language_code text) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_lease_id uuid := gen_random_uuid(); v_claimed uuid;
begin
  v_user_id := public.current_user_id();
  if p_native_language_code is null or p_native_language_code not in ('pt-BR','es','en')
     or (p_native_language_code<>'pt-BR' and not exists(select 1 from public.users where id=v_user_id and native_language_expansion_enabled)) then return null; end if;
  if v_user_id is null or coalesce(p_vocabulary_version ~ '^[0-9a-f]{64}$',false)=false
     or not exists(select 1 from public.language_profiles where id=p_language_profile_id
       and user_id=v_user_id and language_code=p_language_code and level=p_level) then return null; end if;
  delete from public.new_words_content_inventory where user_id=v_user_id
    and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code and expires_at<=clock_timestamp();
  if (select count(*) from public.new_words_content_inventory
      where user_id=v_user_id and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code
        and language_code=p_language_code and level=p_level
        and reserved_session_id is null and expires_at>clock_timestamp()) >= 8 then return null; end if;
  insert into public.new_words_inventory_jobs(user_id,language_profile_id,native_language_code,lease_id,language_code,level,
      vocabulary_version,leased_until,next_allowed_at)
    values(v_user_id,p_language_profile_id,p_native_language_code,v_lease_id,p_language_code,p_level,p_vocabulary_version,
      clock_timestamp()+interval '3 minutes',clock_timestamp())
  on conflict(user_id,language_profile_id,native_language_code) do update
    set lease_id=excluded.lease_id,language_code=excluded.language_code,level=excluded.level,
      vocabulary_version=excluded.vocabulary_version,leased_until=excluded.leased_until
    where public.new_words_inventory_jobs.leased_until<clock_timestamp()
      and public.new_words_inventory_jobs.next_allowed_at<=clock_timestamp()
  returning lease_id into v_claimed;
  return v_claimed;
end; $$;

create or replace function public.claim_new_words_inventory_build(p_language_profile_id uuid, p_language_code text, p_level text, p_vocabulary_version text) returns uuid language sql security invoker set search_path=pg_catalog,public as $$ select public.claim_new_words_inventory_build_v2(p_language_profile_id,p_language_code,p_level,p_vocabulary_version,'pt-BR'); $$;

revoke all on function public.claim_new_words_inventory_build_v2(uuid,text,text,text,text) from public,anon;
grant execute on function public.claim_new_words_inventory_build_v2(uuid,text,text,text,text) to authenticated;

create or replace function public.finish_new_words_inventory_build_v2(p_language_profile_id uuid, p_lease_id uuid, p_language_code text, p_level text,
  p_vocabulary_version text, p_items jsonb, p_native_language_code text) returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_item jsonb; v_sentence jsonb; v_count integer := 0;
begin
  v_user_id := public.current_user_id();
  if p_native_language_code is null or p_native_language_code not in ('pt-BR','es','en') then return 0; end if;
  if v_user_id is null or coalesce(p_vocabulary_version ~ '^[0-9a-f]{64}$',false)=false
     or jsonb_typeof(p_items) is distinct from 'array' then return 0; end if;
  if jsonb_array_length(p_items)>8 then return 0; end if;
  perform 1 from public.new_words_inventory_jobs
    where user_id=v_user_id and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code
      and language_code=p_language_code and level=p_level
      and vocabulary_version=p_vocabulary_version
      and lease_id=p_lease_id and leased_until>clock_timestamp() for update;
  if not found then return 0; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if length(coalesce(v_item->>'lemma','')) not between 1 and 120
       or length(coalesce(v_item->>'translation','')) not between 1 and 240
       or length(coalesce(v_item->>'partOfSpeech',''))>60
       or jsonb_typeof(v_item->'sentences') is distinct from 'array' then return 0; end if;
    if jsonb_array_length(v_item->'sentences') not between 1 and 6 then return 0; end if;
    for v_sentence in select value from jsonb_array_elements(v_item->'sentences') loop
      if length(coalesce(v_sentence->>'text','')) not between 1 and 250
         or length(coalesce(v_sentence->>'translation','')) not between 1 and 250
         or length(coalesce(v_sentence->>'word','')) not between 1 and 120 then return 0; end if;
    end loop;
  end loop;
  delete from public.new_words_content_inventory where user_id=v_user_id
    and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code and reserved_session_id is null
    and expires_at<=clock_timestamp();
  for v_item in select value from jsonb_array_elements(p_items) loop
    exit when (select count(*) from public.new_words_content_inventory where user_id=v_user_id
      and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code and reserved_session_id is null
      and expires_at>clock_timestamp()) >= 8;
    insert into public.new_words_content_inventory(user_id,language_profile_id,native_language_code,language_code,level,
      vocabulary_version,lemma,translation,part_of_speech,sentences)
    values(v_user_id,p_language_profile_id,p_native_language_code,p_language_code,p_level,p_vocabulary_version,
      v_item->>'lemma',v_item->>'translation',v_item->>'partOfSpeech',v_item->'sentences')
    on conflict do nothing;
    if found then v_count := v_count+1; end if;
  end loop;
  update public.new_words_inventory_jobs set lease_id=null,leased_until=clock_timestamp(),
    next_allowed_at=clock_timestamp()+interval '24 hours'
    where user_id=v_user_id and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code and lease_id=p_lease_id;
  return v_count;
end; $$;

create or replace function public.finish_new_words_inventory_build(p_language_profile_id uuid, p_lease_id uuid, p_language_code text, p_level text,
  p_vocabulary_version text, p_items jsonb) returns integer language sql security invoker set search_path=pg_catalog,public as $$ select public.finish_new_words_inventory_build_v2(p_language_profile_id,p_lease_id,p_language_code,p_level,p_vocabulary_version,p_items,'pt-BR'); $$;

revoke all on function public.finish_new_words_inventory_build_v2(uuid,uuid,text,text,text,jsonb,text) from public,anon;
grant execute on function public.finish_new_words_inventory_build_v2(uuid,uuid,text,text,text,jsonb,text) to authenticated;

create or replace function public.reserve_new_words_inventory_v2(p_session_id uuid,p_language_profile_id uuid,p_language_code text,p_level text,p_count integer, p_native_language_code text) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_items jsonb;
begin
  v_user_id := public.current_user_id();
  if p_native_language_code is null or p_native_language_code not in ('pt-BR','es','en') then return '[]'::jsonb; end if;
  if v_user_id is null or coalesce(p_count,0) not between 1 and 8
     or not exists(select 1 from public.language_profiles where id=p_language_profile_id
       and user_id=v_user_id and language_code=p_language_code and level=p_level) then return '[]'::jsonb; end if;
  perform 1 from public.practice_sessions where id=p_session_id
    and user_id=v_user_id and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code
    and type='new_words' and status='preparing' for update;
  if not found then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'lemma',lemma,'translation',translation,
    'partOfSpeech',part_of_speech,'sentences',sentences,'vocabularyVersion',vocabulary_version)
    order by created_at,id),'[]'::jsonb) into v_items
  from public.new_words_content_inventory where reserved_session_id=p_session_id and native_language_code=p_native_language_code;
  if jsonb_array_length(v_items)>0 then return v_items; end if;
  with picked as (
    select id from public.new_words_content_inventory
    where user_id=v_user_id and language_profile_id=p_language_profile_id and native_language_code=p_native_language_code
      and language_code=p_language_code and level=p_level
      and reserved_session_id is null and expires_at>clock_timestamp()
    order by created_at,id for update skip locked limit p_count
  ), reserved as (
    update public.new_words_content_inventory i set reserved_session_id=p_session_id
    from picked where i.id=picked.id
    returning i.id,i.lemma,i.translation,i.part_of_speech,i.sentences,i.vocabulary_version,i.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'lemma',lemma,'translation',translation,
    'partOfSpeech',part_of_speech,'sentences',sentences,'vocabularyVersion',vocabulary_version)
    order by created_at,id),'[]'::jsonb) into v_items from reserved;
  return v_items;
end; $$;

create or replace function public.reserve_new_words_inventory(p_session_id uuid,p_language_profile_id uuid,p_language_code text,p_level text,p_count integer) returns jsonb language sql security invoker set search_path=pg_catalog,public as $$ select public.reserve_new_words_inventory_v2(p_session_id,p_language_profile_id,p_language_code,p_level,p_count,'pt-BR'); $$;

revoke all on function public.reserve_new_words_inventory_v2(uuid,uuid,text,text,integer,text) from public,anon;
grant execute on function public.reserve_new_words_inventory_v2(uuid,uuid,text,text,integer,text) to authenticated;

create or replace function public.capture_generation_job_language() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  select native_language_code into new.native_language_code from public.practice_sessions
    where id=new.session_id and user_id=new.user_id and language_profile_id=new.language_profile_id;
  if not found then raise exception 'generation_snapshot_not_found' using errcode='42501'; end if;
  return new;
end; $$;
drop trigger if exists capture_generation_job_language on public.new_words_generation_jobs;
create trigger capture_generation_job_language before insert on public.new_words_generation_jobs
for each row execute function public.capture_generation_job_language();
commit;
