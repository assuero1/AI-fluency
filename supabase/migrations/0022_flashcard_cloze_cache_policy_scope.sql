-- Qualify ownership checks explicitly inside nested policy queries.
drop policy if exists flashcard_cloze_cache_select on public.flashcard_cloze_cache;
drop policy if exists flashcard_cloze_cache_insert on public.flashcard_cloze_cache;
drop policy if exists flashcard_cloze_cache_update on public.flashcard_cloze_cache;
create policy flashcard_cloze_cache_select on public.flashcard_cloze_cache for select to authenticated
  using (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p
    where p.id = flashcard_cloze_cache.language_profile_id
      and p.user_id = public.current_user_id()));
create policy flashcard_cloze_cache_insert on public.flashcard_cloze_cache for insert to authenticated
  with check (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p
    where p.id = flashcard_cloze_cache.language_profile_id
      and p.user_id = public.current_user_id())
    and exists (select 1 from public.words w
      where w.id = flashcard_cloze_cache.target_word_id
        and w.user_id = public.current_user_id()
        and w.language_profile_id = flashcard_cloze_cache.language_profile_id)
    and (target_sense_id is null or exists (select 1 from public.word_senses s
      where s.id = flashcard_cloze_cache.target_sense_id
        and s.word_id = flashcard_cloze_cache.target_word_id)));
create policy flashcard_cloze_cache_update on public.flashcard_cloze_cache for update to authenticated
  using (user_id = public.current_user_id())
  with check (user_id = public.current_user_id() and exists (
    select 1 from public.language_profiles p
    where p.id = flashcard_cloze_cache.language_profile_id
      and p.user_id = public.current_user_id())
    and exists (select 1 from public.words w
      where w.id = flashcard_cloze_cache.target_word_id
        and w.user_id = public.current_user_id()
        and w.language_profile_id = flashcard_cloze_cache.language_profile_id)
    and (target_sense_id is null or exists (select 1 from public.word_senses s
      where s.id = flashcard_cloze_cache.target_sense_id
        and s.word_id = flashcard_cloze_cache.target_word_id)));
