begin;

-- Drop the public entry point before its helper dependencies.
drop function if exists public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz);

-- Drop only the seven indexes introduced by migration 0015. Extensions,
-- tables, schemas and indexes from earlier migrations remain intact.
drop index if exists public.words_owner_profile_used_page_idx;
drop index if exists public.words_search_document_trgm_idx;
drop index if exists public.words_owner_profile_review_due_idx;
drop index if exists public.word_usage_owner_word_aggregate_idx;
drop index if exists public.word_usage_owner_corrected_idx;
drop index if exists public.word_usage_owner_observed_idx;
drop index if exists public.practice_sessions_owner_profile_started_idx;

-- The search document helper depends on normalization, so remove it first.
drop function if exists public.talkito_words_search_document(text,text,text);
drop function if exists public.talkito_word_strength_score(integer,integer,timestamptz,integer,integer,text,integer,timestamptz);
drop function if exists public.talkito_valid_timezone(text);
drop function if exists public.talkito_try_jsonb(text);
drop function if exists public.talkito_words_normalize(text);

commit;
