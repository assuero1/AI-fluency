drop trigger if exists enqueue_new_words_generation_job on public.practice_sessions;
drop function if exists public.enqueue_new_words_generation_job();
drop function if exists public.claim_new_words_generation_job(uuid,uuid);
drop function if exists public.set_new_words_generation_stage(uuid,uuid,uuid,text);
drop function if exists public.get_new_words_generation_stage(uuid,uuid);
drop table if exists public.new_words_generation_jobs;
