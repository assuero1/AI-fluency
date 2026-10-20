-- Roll back the cache feature as a whole instead of reopening the weaker
-- ownership checks from migration 0021.
drop table if exists public.flashcard_cloze_cache;
