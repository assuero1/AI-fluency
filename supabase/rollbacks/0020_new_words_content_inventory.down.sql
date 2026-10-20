-- Apply only after reverting application code that calls these RPCs.
begin;
drop function if exists public.reserve_new_words_inventory(uuid,uuid,text,text,integer);
drop function if exists public.finish_new_words_inventory_build(uuid,uuid,text,text,text,jsonb);
drop function if exists public.claim_new_words_inventory_build(uuid,text,text,text);
drop table if exists public.new_words_inventory_jobs;
drop table if exists public.new_words_content_inventory;
commit;
