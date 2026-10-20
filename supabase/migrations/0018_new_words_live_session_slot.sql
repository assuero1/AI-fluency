-- The application checks for an open session before creating one, but two
-- requests can pass that check concurrently. PostgreSQL owns the final slot.
create unique index if not exists practice_sessions_one_live_new_words_idx
  on public.practice_sessions (user_id, language_profile_id, type)
  where type = 'new_words' and status in ('preparing', 'active');
