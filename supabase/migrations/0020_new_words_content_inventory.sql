-- Small per-learner inventory. Rows are private; all writes and reservations go
-- through scoped RPCs. A reservation belongs to one preparing session forever.
create table if not exists public.new_words_content_inventory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  language_code text not null,
  level text not null,
  vocabulary_version text not null check (vocabulary_version ~ '^[0-9a-f]{64}$'),
  lemma text not null,
  translation text not null,
  part_of_speech text,
  sentences jsonb not null check (jsonb_typeof(sentences) = 'array'),
  reserved_session_id uuid references public.practice_sessions(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '48 hours')
);
create unique index if not exists new_words_inventory_available_lemma_uidx
  on public.new_words_content_inventory(user_id,language_profile_id,lower(lemma))
  where reserved_session_id is null;
create index if not exists new_words_inventory_available_idx
  on public.new_words_content_inventory(user_id,language_profile_id,language_code,level,expires_at)
  where reserved_session_id is null;
create index if not exists new_words_inventory_session_idx
  on public.new_words_content_inventory(reserved_session_id)
  where reserved_session_id is not null;
alter table public.new_words_content_inventory enable row level security;
revoke all on public.new_words_content_inventory from public, anon, authenticated;

create table if not exists public.new_words_inventory_jobs (
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  lease_id uuid,
  language_code text not null,
  level text not null,
  vocabulary_version text not null,
  leased_until timestamptz not null default '-infinity',
  next_allowed_at timestamptz not null default '-infinity',
  primary key(user_id,language_profile_id)
);
alter table public.new_words_inventory_jobs enable row level security;
revoke all on public.new_words_inventory_jobs from public, anon, authenticated;

create or replace function public.claim_new_words_inventory_build(
  p_language_profile_id uuid, p_language_code text, p_level text, p_vocabulary_version text
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_lease_id uuid := gen_random_uuid(); v_claimed uuid;
begin
  v_user_id := public.current_user_id();
  if v_user_id is null or coalesce(p_vocabulary_version ~ '^[0-9a-f]{64}$',false)=false
     or not exists(select 1 from public.language_profiles where id=p_language_profile_id
       and user_id=v_user_id and language_code=p_language_code and level=p_level) then return null; end if;
  delete from public.new_words_content_inventory where user_id=v_user_id
    and language_profile_id=p_language_profile_id and expires_at<=clock_timestamp();
  if (select count(*) from public.new_words_content_inventory
      where user_id=v_user_id and language_profile_id=p_language_profile_id
        and language_code=p_language_code and level=p_level
        and reserved_session_id is null and expires_at>clock_timestamp()) >= 8 then return null; end if;
  insert into public.new_words_inventory_jobs(user_id,language_profile_id,lease_id,language_code,level,
      vocabulary_version,leased_until,next_allowed_at)
    values(v_user_id,p_language_profile_id,v_lease_id,p_language_code,p_level,p_vocabulary_version,
      clock_timestamp()+interval '3 minutes',clock_timestamp())
  on conflict(user_id,language_profile_id) do update
    set lease_id=excluded.lease_id,language_code=excluded.language_code,level=excluded.level,
      vocabulary_version=excluded.vocabulary_version,leased_until=excluded.leased_until
    where public.new_words_inventory_jobs.leased_until<clock_timestamp()
      and public.new_words_inventory_jobs.next_allowed_at<=clock_timestamp()
  returning lease_id into v_claimed;
  return v_claimed;
end; $$;

create or replace function public.finish_new_words_inventory_build(
  p_language_profile_id uuid, p_lease_id uuid, p_language_code text, p_level text,
  p_vocabulary_version text, p_items jsonb
) returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_item jsonb; v_sentence jsonb; v_count integer := 0;
begin
  v_user_id := public.current_user_id();
  if v_user_id is null or coalesce(p_vocabulary_version ~ '^[0-9a-f]{64}$',false)=false
     or jsonb_typeof(p_items) is distinct from 'array' then return 0; end if;
  if jsonb_array_length(p_items)>8 then return 0; end if;
  perform 1 from public.new_words_inventory_jobs
    where user_id=v_user_id and language_profile_id=p_language_profile_id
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
    and language_profile_id=p_language_profile_id and reserved_session_id is null
    and expires_at<=clock_timestamp();
  for v_item in select value from jsonb_array_elements(p_items) loop
    exit when (select count(*) from public.new_words_content_inventory where user_id=v_user_id
      and language_profile_id=p_language_profile_id and reserved_session_id is null
      and expires_at>clock_timestamp()) >= 8;
    insert into public.new_words_content_inventory(user_id,language_profile_id,language_code,level,
      vocabulary_version,lemma,translation,part_of_speech,sentences)
    values(v_user_id,p_language_profile_id,p_language_code,p_level,p_vocabulary_version,
      v_item->>'lemma',v_item->>'translation',v_item->>'partOfSpeech',v_item->'sentences')
    on conflict do nothing;
    if found then v_count := v_count+1; end if;
  end loop;
  update public.new_words_inventory_jobs set lease_id=null,leased_until=clock_timestamp(),
    next_allowed_at=clock_timestamp()+interval '24 hours'
    where user_id=v_user_id and language_profile_id=p_language_profile_id and lease_id=p_lease_id;
  return v_count;
end; $$;

create or replace function public.reserve_new_words_inventory(
  p_session_id uuid,p_language_profile_id uuid,p_language_code text,p_level text,p_count integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user_id uuid; v_items jsonb;
begin
  v_user_id := public.current_user_id();
  if v_user_id is null or coalesce(p_count,0) not between 1 and 8
     or not exists(select 1 from public.language_profiles where id=p_language_profile_id
       and user_id=v_user_id and language_code=p_language_code and level=p_level) then return '[]'::jsonb; end if;
  perform 1 from public.practice_sessions where id=p_session_id
    and user_id=v_user_id and language_profile_id=p_language_profile_id
    and type='new_words' and status='preparing' for update;
  if not found then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'lemma',lemma,'translation',translation,
    'partOfSpeech',part_of_speech,'sentences',sentences,'vocabularyVersion',vocabulary_version)
    order by created_at,id),'[]'::jsonb) into v_items
  from public.new_words_content_inventory where reserved_session_id=p_session_id;
  if jsonb_array_length(v_items)>0 then return v_items; end if;
  with picked as (
    select id from public.new_words_content_inventory
    where user_id=v_user_id and language_profile_id=p_language_profile_id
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

alter function public.claim_new_words_inventory_build(uuid,text,text,text) owner to postgres;
alter function public.finish_new_words_inventory_build(uuid,uuid,text,text,text,jsonb) owner to postgres;
alter function public.reserve_new_words_inventory(uuid,uuid,text,text,integer) owner to postgres;
revoke all on function public.claim_new_words_inventory_build(uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.finish_new_words_inventory_build(uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.reserve_new_words_inventory(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.claim_new_words_inventory_build(uuid,text,text,text) to authenticated;
grant execute on function public.finish_new_words_inventory_build(uuid,uuid,text,text,text,jsonb) to authenticated;
grant execute on function public.reserve_new_words_inventory(uuid,uuid,text,text,integer) to authenticated;
