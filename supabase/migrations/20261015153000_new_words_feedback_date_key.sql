begin;
-- Daily feedback DATE keys are serialized as UTC midnight. Other legacy
-- timestamps still represent instants and must be compared in the plan's zone.
-- Patch only the known day predicate, preserving the deployed function body,
-- owner, SECURITY DEFINER/search_path and existing execute privileges. Abort on
-- drift rather than replacing an independently changed finalizer. No backfill.
do $migration$
declare
  v_definition text;
  v_old text := $predicate$to_char(date at time zone coalesce(v_plan #>> '{feedback,timeZone}', 'UTC'), 'YYYY-MM-DD')
       = v_plan #>> '{feedback,dateKey}'$predicate$;
  v_new text := $predicate$to_char(case
       when (date at time zone 'UTC')::time = '00:00:00'::time
         then date at time zone 'UTC'
       else date at time zone coalesce(v_plan #>> '{feedback,timeZone}', 'UTC')
     end, 'YYYY-MM-DD') = v_plan #>> '{feedback,dateKey}'$predicate$;
begin
  select pg_get_functiondef('public.finalize_new_words_completion_effects(text,uuid,text)'::regprocedure)
    into v_definition;
  if strpos(v_definition, v_new) > 0 and strpos(v_definition, v_old) = 0 then
    return; -- Already applied; never repeat completion effects.
  end if;
  if (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'Unexpected new-words feedback day predicate; review function drift before applying';
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$migration$;
commit;
