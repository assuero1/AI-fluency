-- Apply only after reverting application code to the legacy claim/finalize path.
begin;
drop function if exists public.complete_new_words_practice_durable(
  text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb
);
commit;
