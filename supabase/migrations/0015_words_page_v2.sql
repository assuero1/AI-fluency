-- One tenant-scoped statement returns a 20-row vocabulary page plus aggregates.
-- The API no longer downloads all words/usage summaries to the Next process.

create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function public.talkito_words_normalize(value text)
returns text
language sql
immutable
strict
set search_path = pg_catalog, public, extensions
as $$
  select regexp_replace(lower(extensions.unaccent(value)), '\s+', ' ', 'g')
$$;

create or replace function public.talkito_words_search_document(display_text text, lemma text, translation text)
returns text
language sql
immutable
set search_path = pg_catalog, public, extensions
as $$
  select public.talkito_words_normalize(coalesce(display_text, '') || ' ' || coalesce(lemma, '') || ' ' || coalesce(translation, ''))
$$;

create or replace function public.talkito_try_jsonb(value text)
returns jsonb
language plpgsql
immutable
set search_path = pg_catalog
as $$
begin
  return coalesce(value::jsonb, '{}'::jsonb);
exception when others then
  return '{}'::jsonb;
end;
$$;

create or replace function public.talkito_valid_timezone(value text)
returns text
language plpgsql
stable
set search_path = pg_catalog
as $$
begin
  perform clock_timestamp() at time zone coalesce(nullif(value, ''), 'UTC');
  return coalesce(nullif(value, ''), 'UTC');
exception when invalid_parameter_value then
  return 'UTC';
end;
$$;

create or replace function public.talkito_word_strength_score(
  p_correct_uses integer,
  p_conversation_count integer,
  p_last_used_at timestamptz,
  p_review_streak integer,
  p_lapse_count integer,
  p_last_rating text,
  p_correction_count integer,
  p_now timestamptz
) returns integer
language sql
immutable
set search_path = pg_catalog
as $$
  select greatest(0, least(100,
    least(40, greatest(0, p_correct_uses) * 8) +
    least(25, greatest(0, p_conversation_count) * 8) +
    case
      when p_last_used_at is null then 0
      when greatest(0, floor(extract(epoch from (p_now - p_last_used_at)) / 86400)) <= 7 then 15
      when greatest(0, floor(extract(epoch from (p_now - p_last_used_at)) / 86400)) <= 30 then 10
      when greatest(0, floor(extract(epoch from (p_now - p_last_used_at)) / 86400)) <= 90 then 4
      else 0
    end +
    least(15, greatest(0, p_review_streak) * 3) +
    case p_last_rating when 'easy' then 5 when 'good' then 3 when 'forgot' then -6 else 0 end -
    least(20, greatest(0, p_lapse_count) * 5) -
    least(15, greatest(0, p_correction_count) * 3)
  ))::integer
$$;

create or replace function public.get_words_page_v2(
  p_language_profile_id uuid,
  p_filter text default 'all',
  p_query text default '',
  p_page integer default 1,
  p_page_size integer default 20,
  p_now timestamptz default clock_timestamp()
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
        public.talkito_words_search_document(w.display_text, w.lemma, w.translation)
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
        public.talkito_words_search_document(w.display_text, w.lemma, w.translation)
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
      w.*,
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
        'translation', coalesce(nullif(w.translation, ''), 'Tradução a adicionar'),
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

alter function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) owner to postgres;
revoke all on function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) from public, anon;
grant execute on function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) to authenticated;

revoke all on function public.talkito_words_normalize(text) from public, anon, authenticated;
grant execute on function public.talkito_words_normalize(text) to authenticated;
revoke all on function public.talkito_words_search_document(text,text,text) from public, anon, authenticated;
grant execute on function public.talkito_words_search_document(text,text,text) to authenticated;
revoke all on function public.talkito_try_jsonb(text) from public, anon, authenticated;
revoke all on function public.talkito_valid_timezone(text) from public, anon, authenticated;
revoke all on function public.talkito_word_strength_score(integer,integer,timestamptz,integer,integer,text,integer,timestamptz) from public, anon, authenticated;

create index if not exists words_owner_profile_used_page_idx
  on public.words(user_id, language_profile_id, (coalesce(last_used_at, first_used_at, '-infinity'::timestamptz)) desc, id asc);
create index if not exists words_search_document_trgm_idx
  on public.words using gin (public.talkito_words_search_document(display_text, lemma, translation) extensions.gin_trgm_ops);
create index if not exists words_owner_profile_review_due_idx
  on public.words(user_id, language_profile_id, review_due_at, id)
  where review_due_at is not null;
create index if not exists word_usage_owner_word_aggregate_idx
  on public.word_usage_summaries(user_id, word_id);
create index if not exists word_usage_owner_corrected_idx
  on public.word_usage_summaries(user_id, word_id)
  where coalesce(correction_count, 0) > 0;
create index if not exists word_usage_owner_observed_idx
  on public.word_usage_summaries(user_id, word_id)
  where coalesce(observed_count, 0) > 0;
create index if not exists practice_sessions_owner_profile_started_idx
  on public.practice_sessions(user_id, language_profile_id, started_at desc)
  where type = 'flashcards' and status in ('active', 'completed');
