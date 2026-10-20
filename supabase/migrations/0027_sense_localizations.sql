begin;
create table if not exists public.word_sense_localizations (
  id uuid not null default gen_random_uuid() unique,
  sense_id uuid not null references public.word_senses(id) on delete cascade,
  word_id uuid not null references public.words(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  native_language_code text not null check (native_language_code in ('pt-BR','es','en')),
  translation text not null check (length(btrim(translation)) between 1 and 1200),
  source_translation_hash text not null check (source_translation_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (sense_id,native_language_code)
);
alter table public.word_sense_localizations enable row level security;
revoke all on public.word_sense_localizations from anon, authenticated;
grant select on public.word_sense_localizations to authenticated;
drop policy if exists word_sense_localizations_select_own on public.word_sense_localizations;
create policy word_sense_localizations_select_own on public.word_sense_localizations for select to authenticated
using (user_id = (select public.current_user_id()) and exists (
  select 1 from public.word_senses s join public.words w on w.id=s.word_id join public.language_profiles p on p.id=w.language_profile_id
  where s.id=sense_id and w.id=word_sense_localizations.word_id
    and p.id=word_sense_localizations.language_profile_id
    and s.user_id=word_sense_localizations.user_id and w.user_id=s.user_id and p.user_id=s.user_id
));

create or replace function public.sense_translation_hash(p_locale text,p_translation text,p_context text)
returns text language sql immutable set search_path = pg_catalog, public as $$
  select encode(extensions.digest('2|' || coalesce(p_locale,'pt-BR') || '|' || octet_length(normalize(p_translation,NFC)) || ':' || normalize(p_translation,NFC)
    || '|' || octet_length(coalesce(p_context,'')) || ':' || coalesce(p_context,''), 'sha256'), 'hex');
$$;
revoke all on function public.sense_translation_hash(text,text,text) from public, anon;

create or replace function public.save_sense_localization(p_user_id uuid,p_profile_id uuid,p_sense_id uuid,p_native_language_code text,p_translation text,p_source_translation_hash text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_sense public.word_senses%rowtype; v_word public.words%rowtype; v_translation text;
begin
  if p_user_id is distinct from public.current_user_id() then raise exception 'sense_not_found' using errcode='42501'; end if;
  select * into v_sense from public.word_senses where id=p_sense_id and user_id=p_user_id for update;
  if not found then raise exception 'sense_not_found' using errcode='42501'; end if;
  select * into v_word from public.words where id=v_sense.word_id and user_id=p_user_id and language_profile_id=p_profile_id;
  if not found or not exists (select 1 from public.language_profiles where id=p_profile_id and user_id=p_user_id) then
    raise exception 'sense_not_found' using errcode='42501'; end if;
  if p_source_translation_hash is distinct from public.sense_translation_hash(v_sense.translation_locale,v_sense.translation,v_sense.example_sentence) then
    raise exception 'translation_source_changed' using errcode='40001'; end if;
  insert into public.word_sense_localizations(sense_id,word_id,user_id,language_profile_id,native_language_code,translation,source_translation_hash)
  values(p_sense_id,v_word.id,p_user_id,p_profile_id,p_native_language_code,p_translation,p_source_translation_hash)
  on conflict(sense_id,native_language_code) do update set translation = case
    when word_sense_localizations.source_translation_hash=excluded.source_translation_hash then word_sense_localizations.translation else excluded.translation end,
    source_translation_hash=excluded.source_translation_hash,updated_at=now()
  returning translation into v_translation;
  return jsonb_build_object('translation',v_translation);
end;
$$;
revoke all on function public.save_sense_localization(uuid,uuid,uuid,text,text,text) from public, anon;
grant execute on function public.save_sense_localization(uuid,uuid,uuid,text,text,text) to authenticated;

-- Read a primary meaning without confusing its original language with the
-- requested presentation language. NULL means a recoverable pending gloss.
create or replace function public.localized_primary_word_gloss(p_word_id uuid,p_native_language_code text)
returns text language sql stable security definer set search_path=pg_catalog,public as $$
  select case when coalesce(s.translation_locale,w.translation_locale,'pt-BR')=p_native_language_code
    then coalesce(nullif(s.translation,''),nullif(w.translation,'')) else l.translation end
  from public.words w
  left join lateral (select ws.* from public.word_senses ws where ws.word_id=w.id and ws.user_id=w.user_id order by ws.is_primary desc nulls last,ws.sense_order nulls last,ws.id limit 1) s on true
  left join public.word_sense_localizations l on l.sense_id=s.id and l.native_language_code=p_native_language_code
    and l.source_translation_hash=public.sense_translation_hash(s.translation_locale,s.translation,s.example_sentence)
  where w.id=p_word_id and w.user_id=public.current_user_id();
$$;
revoke all on function public.localized_primary_word_gloss(uuid,text) from public,anon;
grant execute on function public.localized_primary_word_gloss(uuid,text) to authenticated;

create or replace function public.get_words_page_v3(
  p_language_profile_id uuid,
  p_filter text default 'all',
  p_query text default '',
  p_page integer default 1,
  p_page_size integer default 20,
  p_now timestamptz default clock_timestamp(),
  p_native_language_code text default 'pt-BR'
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_profile public.language_profiles%rowtype;
  v_user public.users%rowtype;
  v_filter text := case when p_filter in ('all','recent','review','corrected') then p_filter else 'all' end;
  v_query text := left(public.talkito_words_normalize(coalesce(p_query, '')), 80);
  v_query_pattern text := replace(replace(replace(v_query, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_');
  v_requested_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := greatest(1, least(20, coalesce(p_page_size, 20)));
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_timezone text;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_profile
  from public.language_profiles
  where id = p_language_profile_id and user_id = v_user_id;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  select * into v_user from public.users where id = v_user_id;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  if p_native_language_code not in ('pt-BR','es','en') then raise exception 'invalid_native_language' using errcode='22023'; end if;
  -- Search must never silently omit meanings whose localization is pending.
  if v_query<>'' and exists(select 1 from public.words w where w.user_id=v_user_id and w.language_profile_id=p_language_profile_id
    and public.localized_primary_word_gloss(w.id,p_native_language_code) is null) then
    raise exception 'translation_unavailable' using errcode='55000';
  end if;
  v_timezone := public.talkito_valid_timezone(v_user.timezone);
  v_day_start := date_trunc('day', p_now at time zone v_timezone) at time zone v_timezone;
  v_day_end := v_day_start + interval '1 day' - interval '1 microsecond';

  with
  -- Exact page counts necessarily inspect matching keys. They are independent
  -- from the item pipeline and never cause usage enrichment before LIMIT.
  filtered_count as materialized (
    select count(*)::integer as total_filtered
    from public.words w
    where w.user_id = v_user_id
      and w.language_profile_id = p_language_profile_id
      and (nullif(btrim(w.display_text), '') is not null or nullif(btrim(w.lemma), '') is not null)
      and (
        v_query = '' or
        public.talkito_words_search_document(w.display_text, w.lemma, public.localized_primary_word_gloss(w.id,p_native_language_code))
          like '%' || v_query_pattern || '%' escape E'\\'
      )
      and case v_filter
        when 'recent' then coalesce(w.last_used_at, w.first_used_at, '-infinity'::timestamptz) >= p_now - interval '7 days'
        when 'review' then
          (
            w.review_due_at is not null and w.review_due_at <= p_now
            or exists (
              select 1 from public.word_usage_summaries filter_correction
              where filter_correction.user_id = v_user_id
                and filter_correction.word_id = w.id
                and coalesce(filter_correction.correction_count, 0) > 0
            )
          )
          and exists (
            select 1 from public.word_usage_summaries filter_occurrence
            where filter_occurrence.user_id = v_user_id
              and filter_occurrence.word_id = w.id
              and coalesce(filter_occurrence.observed_count, 0) > 0
          )
        when 'corrected' then exists (
          select 1 from public.word_usage_summaries filter_correction
          where filter_correction.user_id = v_user_id
            and filter_correction.word_id = w.id
            and coalesce(filter_correction.correction_count, 0) > 0
        )
        else true
      end
  ),
  paging as materialized (
    select
      least(v_requested_page, greatest(1, ceil(total_filtered::numeric / v_page_size)::integer)) as page,
      greatest(1, ceil(total_filtered::numeric / v_page_size)::integer) as total_pages,
      total_filtered
    from filtered_count
  ),
  page_word_ids as materialized (
    select
      w.id,
      coalesce(w.last_used_at, w.first_used_at, '-infinity'::timestamptz) as sort_used_at
    from public.words w cross join paging p
    where w.user_id = v_user_id
      and w.language_profile_id = p_language_profile_id
      and (nullif(btrim(w.display_text), '') is not null or nullif(btrim(w.lemma), '') is not null)
      and (
        v_query = '' or
        public.talkito_words_search_document(w.display_text, w.lemma, public.localized_primary_word_gloss(w.id,p_native_language_code))
          like '%' || v_query_pattern || '%' escape E'\\'
      )
      and case v_filter
        when 'recent' then coalesce(w.last_used_at, w.first_used_at, '-infinity'::timestamptz) >= p_now - interval '7 days'
        when 'review' then
          (
            w.review_due_at is not null and w.review_due_at <= p_now
            or exists (
              select 1 from public.word_usage_summaries filter_correction
              where filter_correction.user_id = v_user_id
                and filter_correction.word_id = w.id
                and coalesce(filter_correction.correction_count, 0) > 0
            )
          )
          and exists (
            select 1 from public.word_usage_summaries filter_occurrence
            where filter_occurrence.user_id = v_user_id
              and filter_occurrence.word_id = w.id
              and coalesce(filter_occurrence.observed_count, 0) > 0
          )
        when 'corrected' then exists (
          select 1 from public.word_usage_summaries filter_correction
          where filter_correction.user_id = v_user_id
            and filter_correction.word_id = w.id
            and coalesce(filter_correction.correction_count, 0) > 0
        )
        else true
      end
    order by coalesce(w.last_used_at, w.first_used_at, '-infinity'::timestamptz) desc, w.id asc
    offset (((select page from paging) - 1)::bigint * v_page_size)
    limit v_page_size
  ),
  page_usage_by_word as materialized (
    select
      s.word_id,
      coalesce(sum(s.observed_count), 0)::integer as occurrence_count,
      coalesce(sum(s.correct_use_count), 0)::integer as aggregated_uses,
      coalesce(sum(s.correction_count), 0)::integer as correction_count,
      count(*) filter (where coalesce(s.correct_use_count, 0) > 0)::integer as conversation_count
    from page_word_ids page_id
    join public.word_usage_summaries s
      on s.user_id = v_user_id and s.word_id = page_id.id
    group by s.word_id
  ),
  page_raw as materialized (
    select
      w.*,
      coalesce(u.occurrence_count, 0) as occurrence_count,
      coalesce(u.correction_count, 0) as correction_count,
      coalesce(w.total_uses, u.aggregated_uses, 0)::integer as resolved_total_uses,
      greatest(coalesce(w.total_uses, 0), coalesce(u.aggregated_uses, 0))::integer as correct_uses,
      coalesce(u.conversation_count, 0) as conversation_count,
      ((w.review_due_at is not null and w.review_due_at <= p_now) or coalesce(u.correction_count, 0) > 0)
        and coalesce(u.occurrence_count, 0) > 0 as needs_review,
      page_id.sort_used_at
    from page_word_ids page_id
    join public.words w on w.id = page_id.id
    left join page_usage_by_word u on u.word_id = page_id.id
  ),
  page_scored as materialized (
    select r.*,
      public.talkito_word_strength_score(
        r.correct_uses, r.conversation_count, nullif(r.sort_used_at, '-infinity'::timestamptz),
        coalesce(r.review_streak, 0), coalesce(r.lapse_count, 0), r.last_rating,
        r.correction_count, p_now
      ) as strength_score
    from page_raw r
  ),
  page_enriched as materialized (
    select s.*,
      case
        when s.strength_score >= 65 and s.correct_uses >= 5 and s.conversation_count >= 2 and coalesce(s.last_rating, '') <> 'forgot' then 'strong'
        when s.strength_score >= 35 and s.correct_uses >= 3 then 'consolidating'
        when s.correct_uses > 0 or coalesce(s.review_streak, 0) > 0 then 'learning'
        else 'new'
      end as strength_level
    from page_scored s
  ),
  -- Exact global distribution/queue totals necessarily aggregate the scoped
  -- collection. This branch is separate from page_word_ids: it cannot widen
  -- the <=20 page usage join or the JSON item payload.
  summary_usage_by_word as materialized (
    select
      s.word_id,
      coalesce(sum(s.observed_count), 0)::integer as occurrence_count,
      coalesce(sum(s.correct_use_count), 0)::integer as aggregated_uses,
      coalesce(sum(s.correction_count), 0)::integer as correction_count,
      count(*) filter (where coalesce(s.correct_use_count, 0) > 0)::integer as conversation_count
    from public.word_usage_summaries s
    join public.words owned_word
      on owned_word.id = s.word_id
      and owned_word.user_id = v_user_id
      and owned_word.language_profile_id = p_language_profile_id
    where s.user_id = v_user_id
    group by s.word_id
  ),
  summary_raw as materialized (
    select
      w.first_used_at,
      w.review_due_at,
      w.review_streak,
      w.lapse_count,
      w.last_rating,
      w.review_state,
      w.last_reviewed_at,
      w.leech_flagged_at,
      coalesce(u.occurrence_count, 0) as occurrence_count,
      coalesce(u.correction_count, 0) as correction_count,
      coalesce(w.total_uses, u.aggregated_uses, 0)::integer as resolved_total_uses,
      greatest(coalesce(w.total_uses, 0), coalesce(u.aggregated_uses, 0))::integer as correct_uses,
      coalesce(u.conversation_count, 0) as conversation_count,
      ((w.review_due_at is not null and w.review_due_at <= p_now) or coalesce(u.correction_count, 0) > 0)
        and coalesce(u.occurrence_count, 0) > 0 as needs_review,
      coalesce(w.last_used_at, w.first_used_at, '-infinity'::timestamptz) as sort_used_at
    from public.words w
    left join summary_usage_by_word u on u.word_id = w.id
    where w.user_id = v_user_id
      and w.language_profile_id = p_language_profile_id
      and (nullif(btrim(w.display_text), '') is not null or nullif(btrim(w.lemma), '') is not null)
  ),
  summary_scored as materialized (
    select r.*,
      public.talkito_word_strength_score(
        r.correct_uses, r.conversation_count, nullif(r.sort_used_at, '-infinity'::timestamptz),
        coalesce(r.review_streak, 0), coalesce(r.lapse_count, 0), r.last_rating,
        r.correction_count, p_now
      ) as strength_score
    from summary_raw r
  ),
  summary_enriched as materialized (
    select s.*,
      case
        when s.strength_score >= 65 and s.correct_uses >= 5 and s.conversation_count >= 2 and coalesce(s.last_rating, '') <> 'forgot' then 'strong'
        when s.strength_score >= 35 and s.correct_uses >= 3 then 'consolidating'
        when s.correct_uses > 0 or coalesce(s.review_streak, 0) > 0 then 'learning'
        else 'new'
      end as strength_level
    from summary_scored s
  ),
  summary as (
    select
      count(*)::integer as total_words,
      coalesce(sum(resolved_total_uses), 0)::integer as total_uses,
      count(*) filter (where first_used_at >= p_now - interval '7 days')::integer as weekly_new,
      count(*) filter (where needs_review)::integer as to_review,
      count(*) filter (where correction_count > 0)::integer as corrected_words,
      count(*) filter (where coalesce(review_state, 'new') = 'new')::integer as new_words,
      count(*) filter (where review_state = 'learning')::integer as learning_words,
      count(*) filter (where review_state = 'review')::integer as review_words,
      count(*) filter (where review_state = 'difficult')::integer as difficult_words,
      count(*) filter (where strength_level = 'strong')::integer as strong_words,
      count(*) filter (where resolved_total_uses = 0)::integer as unused_words,
      count(*) filter (where last_reviewed_at is null)::integer as new_available,
      count(*) filter (where last_reviewed_at is not null and review_due_at is not null and review_due_at <= v_day_end)::integer as due_count,
      least(30, count(*) filter (where review_state = 'difficult' or leech_flagged_at is not null))::integer as queue_difficult_count
    from summary_enriched
  ),
  introduced as (
    select coalesce(sum(case
      when (public.talkito_try_jsonb(ps.focus)->>'newCardsIntroduced') ~ '^[0-9]{1,6}$'
        then (public.talkito_try_jsonb(ps.focus)->>'newCardsIntroduced')::integer
      else 0
    end), 0)::integer as count
    from public.practice_sessions ps
    where ps.user_id = v_user_id
      and ps.language_profile_id = p_language_profile_id
      and ps.type = 'flashcards'
      and ps.status in ('active', 'completed')
      and coalesce(ps.started_at, ps.created_at) >= v_day_start
      and (public.talkito_try_jsonb(ps.focus)->>'queueKind') = 'daily'
  ),
  queue as (
    select
      s.due_count,
      least(s.new_available, greatest(0, least(50, coalesce(v_user.daily_new_cards_quota, 10)) - i.count))::integer as new_count,
      s.new_available,
      i.count as introduced_today,
      least(50, greatest(0, coalesce(v_user.daily_new_cards_quota, 10)))::integer as quota,
      s.queue_difficult_count as difficult_count
    from summary s cross join introduced i
  )
  select jsonb_build_object(
    'page', p.page,
    'totalPages', p.total_pages,
    'totalFiltered', p.total_filtered,
    'words', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id,
        'displayText', coalesce(nullif(w.display_text, ''), nullif(w.lemma, ''), 'Palavra sem nome'),
        'lemma', coalesce(nullif(w.lemma, ''), w.display_text, ''),
        'translation', public.localized_primary_word_gloss(w.id,p_native_language_code),
        'partOfSpeech', coalesce(w.part_of_speech, ''),
        'totalUses', w.resolved_total_uses,
        'familiarityScore', coalesce(w.familiarity_score, 0),
        'firstUsedAt', coalesce(w.first_used_at::text, ''),
        'lastUsedAt', coalesce(w.last_used_at::text, w.first_used_at::text, ''),
        'reviewDueAt', coalesce(w.review_due_at::text, ''),
        'reviewIntervalDays', coalesce(w.review_interval_days, 0),
        'reviewEase', coalesce(w.review_ease, 0),
        'reviewStreak', coalesce(w.review_streak, 0),
        'lapseCount', coalesce(w.lapse_count, 0),
        'lastReviewedAt', coalesce(w.last_reviewed_at::text, ''),
        'lastRating', coalesce(w.last_rating, ''),
        'averageResponseTimeMs', coalesce(w.average_response_time_ms, 0),
        'reviewState', coalesce(w.review_state, 'new'),
        'reviewVersion', coalesce(w.review_version, ''),
        'occurrenceCount', w.occurrence_count,
        'correctionCount', w.correction_count,
        'needsReview', w.needs_review,
        'correctUses', w.correct_uses,
        'conversationCount', w.conversation_count,
        'strengthScore', w.strength_score,
        'strengthLevel', w.strength_level
      ) order by w.sort_used_at desc, w.id asc)
      from page_enriched w
    ), '[]'::jsonb),
    'summary', jsonb_build_object(
      'totalWords', s.total_words, 'totalUses', s.total_uses, 'weeklyNew', s.weekly_new,
      'toReview', s.to_review, 'correctedWords', s.corrected_words, 'newWords', s.new_words,
      'learningWords', s.learning_words, 'reviewWords', s.review_words,
      'difficultWords', s.difficult_words, 'strongWords', s.strong_words, 'unusedWords', s.unused_words
    ),
    'dailyQueue', jsonb_build_object(
      'dueCount', q.due_count, 'newCount', q.new_count,
      'sessionCardCount', least(30, q.due_count + q.new_count),
      'remainingCount', greatest(0, q.due_count + q.new_count - 30),
      'newAvailable', q.new_available, 'introducedToday', q.introduced_today,
      'quota', q.quota,
      'estimatedMinutes', case when q.due_count + q.new_count = 0 then 0 else greatest(1, ceil(least(30, q.due_count + q.new_count)::numeric / 5)::integer) end,
      'difficultCount', q.difficult_count
    )
  ) into v_result
  from paging p cross join summary s cross join queue q;

  return v_result;
end;
$$;

alter function public.get_words_page_v3(uuid,text,text,integer,integer,timestamptz,text) owner to postgres;
revoke all on function public.get_words_page_v3(uuid,text,text,integer,integer,timestamptz,text) from public, anon;
grant execute on function public.get_words_page_v3(uuid,text,text,integer,integer,timestamptz,text) to authenticated;

-- Bounded recovery work for searches whose native gloss index is not ready.
create or replace function public.get_pending_word_localizations(p_language_profile_id uuid,p_native_language_code text,p_limit integer default 5)
returns uuid[] language plpgsql security definer set search_path=public,pg_temp as $$
declare v_user uuid; v_ids uuid[];
begin
  select id into v_user from public.users where auth_user_id=auth.uid();
  if v_user is null or not exists(select 1 from public.language_profiles where id=p_language_profile_id and user_id=v_user) then raise insufficient_privilege; end if;
  if p_native_language_code not in ('pt-BR','es','en') then raise invalid_parameter_value; end if;
  select coalesce(array_agg(pending.id),'{}'::uuid[]) into v_ids from (
    select w.id from public.words w where w.user_id=v_user and w.language_profile_id=p_language_profile_id
      and public.localized_primary_word_gloss(w.id,p_native_language_code) is null
    order by w.id limit greatest(1,least(20,coalesce(p_limit,5)))
  ) pending;
  return v_ids;
end;
$$;
alter function public.get_pending_word_localizations(uuid,text,integer) owner to postgres;
revoke all on function public.get_pending_word_localizations(uuid,text,integer) from public,anon;
grant execute on function public.get_pending_word_localizations(uuid,text,integer) to authenticated;

commit;
