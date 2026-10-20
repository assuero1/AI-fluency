-- Validated cloze phrases are private to the learner and language profile.
-- cache_key includes the word, selected sense, language, level, target form,
-- and translation; changing any of them makes an old phrase unreachable.
create table if not exists public.flashcard_cloze_cache (
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  cache_key text not null check (cache_key ~ '^[0-9a-f]{64}$'),
  target_word_id uuid not null references public.words(id) on delete cascade,
  target_sense_id uuid references public.word_senses(id) on delete cascade,
  sentence text not null check (length(sentence) between 1 and 250),
  translation text not null check (length(translation) between 1 and 250),
  supporting_word_ids jsonb not null default '[]'::jsonb check (jsonb_typeof(supporting_word_ids) = 'array'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  primary key (user_id, language_profile_id, cache_key)
);
create index if not exists flashcard_cloze_cache_expiry_idx on public.flashcard_cloze_cache(expires_at);
alter table public.flashcard_cloze_cache enable row level security;
create policy flashcard_cloze_cache_select on public.flashcard_cloze_cache for select to authenticated
  using (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p where p.id = language_profile_id and p.user_id = user_id));
create policy flashcard_cloze_cache_insert on public.flashcard_cloze_cache for insert to authenticated
  with check (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p where p.id = language_profile_id and p.user_id = user_id)
    and exists (select 1 from public.words w where w.id = target_word_id and w.user_id = user_id and w.language_profile_id = language_profile_id)
    and (target_sense_id is null or exists (select 1 from public.word_senses s where s.id = target_sense_id and s.word_id = target_word_id)));
create policy flashcard_cloze_cache_update on public.flashcard_cloze_cache for update to authenticated
  using (user_id = public.current_user_id())
  with check (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p where p.id = language_profile_id and p.user_id = user_id)
    and exists (select 1 from public.words w where w.id = target_word_id and w.user_id = user_id and w.language_profile_id = language_profile_id)
    and (target_sense_id is null or exists (select 1 from public.word_senses s where s.id = target_sense_id and s.word_id = target_word_id)));
grant select, insert, update on public.flashcard_cloze_cache to authenticated;
