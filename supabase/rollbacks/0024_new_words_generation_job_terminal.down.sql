drop trigger if exists sync_new_words_generation_job_terminal on public.practice_sessions;
drop function if exists public.sync_new_words_generation_job_terminal();
drop function if exists public.fail_new_words_generation_job(uuid,uuid,uuid,text);
