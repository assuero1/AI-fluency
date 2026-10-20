-- Keep the existing claim and finalizer for recovery of older effects_pending
-- sessions. New completions run both in one PostgreSQL transaction.
create or replace function public.complete_new_words_practice_durable(
  p_session_id text,
  p_language_profile_id uuid,
  p_client_completion_id text,
  p_result jsonb,
  p_ended_at timestamptz,
  p_duration_seconds integer,
  p_sentence_count integer,
  p_correct_count integer,
  p_score numeric,
  p_new_senses_added integer,
  p_effects_plan jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_claim jsonb;
begin
  v_claim := public.claim_new_words_completion(
    p_session_id, p_language_profile_id, p_client_completion_id, p_result,
    p_ended_at, p_duration_seconds, p_sentence_count, p_correct_count,
    p_score, p_new_senses_added, p_effects_plan
  );
  if v_claim ->> 'status' = 'effects_pending' then
    return public.finalize_new_words_completion_effects(
      p_session_id, p_language_profile_id, p_client_completion_id
    );
  end if;
  return v_claim;
end;
$$;

alter function public.complete_new_words_practice_durable(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb) owner to postgres;
revoke all on function public.complete_new_words_practice_durable(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb) from public, anon, authenticated;
grant execute on function public.complete_new_words_practice_durable(text,uuid,text,jsonb,timestamptz,integer,integer,integer,numeric,integer,jsonb) to authenticated;
