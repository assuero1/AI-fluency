-- Apply only after reverting application code that depends on this slot.
begin;
drop index if exists public.practice_sessions_one_live_new_words_idx;
commit;
