-- Conclusão durável de Palavras Novas. A primeira RPC só registra a intenção
-- e o plano imutável. A segunda aplica todos os efeitos persistentes e muda a
-- sessão para completed na mesma transação PostgreSQL; qualquer erro faz
-- rollback integral e deixa effects_pending para o próximo retry.

-- Torna ownership parte da própria referência do ledger, além da validação
-- nas RPCs. Isso impede que uma sessão de um tenant seja combinada com o
-- user/profile de outro até por uma futura rotina privilegiada defeituosa.
create unique index if not exists practice_sessions_id_owner_profile_uidx
  on public.practice_sessions (id, user_id, language_profile_id);

create table if not exists public.new_words_completion_effects (
  session_id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  language_profile_id uuid not null references public.language_profiles(id) on delete cascade,
  completion_id text not null check (length(completion_id) between 8 and 128),
  result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 65536),
  effect_plan jsonb not null check (jsonb_typeof(effect_plan) = 'object' and octet_length(effect_plan::text) <= 32768),
  state text not null check (state in ('effects_pending', 'effects_completed')) default 'effects_pending',
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, completion_id),
  constraint new_words_completion_effects_session_owner_fkey
    foreign key (session_id, user_id, language_profile_id)
    references public.practice_sessions (id, user_id, language_profile_id)
    on delete cascade
);

create index if not exists new_words_completion_effects_user_profile_idx
  on public.new_words_completion_effects (user_id, language_profile_id);

-- Defesa adicional para eventos observáveis por conclusão. O ledger já
-- serializa o executor; esta chave também protege reparos e futuras rotinas.
create unique index if not exists app_events_new_words_completion_effect_uidx
  on public.app_events (
    user_id,
    event_name,
    (payload ->> 'completion_id'),
    (payload ->> 'effect_key')
  )
  where payload ? 'completion_id' and payload ? 'effect_key';

alter table public.new_words_completion_effects enable row level security;

drop policy if exists new_words_completion_effects_select_own on public.new_words_completion_effects;
drop policy if exists new_words_completion_effects_insert_own on public.new_words_completion_effects;
drop policy if exists new_words_completion_effects_update_own on public.new_words_completion_effects;
-- O ledger é uma implementação privada. Nem o próprio usuário pode inserir,
-- ler ou alterar claim, resultado, plano ou estado fora das RPCs abaixo.
revoke all on table public.new_words_completion_effects from public, anon, authenticated;

drop function if exists public.claim_new_words_completion(text, uuid, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, integer);
drop function if exists public.claim_new_words_completion(text, uuid, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, integer, jsonb);

create or replace function public.claim_new_words_completion(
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
  v_authenticated_user_id uuid;
  v_session public.practice_sessions%rowtype;
  v_ledger public.new_words_completion_effects%rowtype;
  v_focus jsonb;
begin
  v_authenticated_user_id := public.current_user_id();
  if v_authenticated_user_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  if coalesce(length(p_client_completion_id), 0) not between 8 and 128
     or jsonb_typeof(coalesce(p_result, 'null'::jsonb)) <> 'object'
     or octet_length(coalesce(p_result, 'null'::jsonb)::text) > 65536
     or jsonb_typeof(coalesce(p_effects_plan, 'null'::jsonb)) <> 'object'
     or octet_length(coalesce(p_effects_plan, 'null'::jsonb)::text) > 32768
     or jsonb_typeof(coalesce(p_effects_plan -> 'achievements', 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_effects_plan -> 'questAwards', 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_effects_plan -> 'baseXp', 'null'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_effects_plan -> 'feedback', 'null'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_effects_plan -> 'completionEvent', 'null'::jsonb)) <> 'object'
     or p_ended_at is null
     or coalesce(p_duration_seconds, -1) not between 0 and 86400
     or coalesce(p_sentence_count, -1) not between 0 and 100
     or coalesce(p_correct_count, -1) not between 0 and coalesce(p_sentence_count, -1)
     or coalesce(p_score, -1) not between 0 and 100
     or coalesce(p_new_senses_added, -1) not between 0 and 100 then
    return jsonb_build_object('status', 'conflict');
  end if;
  if jsonb_array_length(p_effects_plan -> 'achievements') > 16
     or jsonb_array_length(p_effects_plan -> 'questAwards') > 12 then
    return jsonb_build_object('status', 'conflict');
  end if;

  -- Valida perfil, sessão e tipo do tenant antes de obter qualquer lock.
  select ps.* into v_session
    from public.practice_sessions ps
    join public.language_profiles lp
      on lp.id = ps.language_profile_id
     and lp.user_id = v_authenticated_user_id
   where (ps.id::text = p_session_id or ps.legacy_id = p_session_id)
     and ps.user_id = v_authenticated_user_id
     and ps.language_profile_id = p_language_profile_id
     and ps.type = 'new_words'
   for update of ps;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_ledger
    from public.new_words_completion_effects
   where session_id = v_session.id
     and user_id = v_authenticated_user_id
     and language_profile_id = p_language_profile_id
   for update;

  if found then
    if v_ledger.completion_id <> p_client_completion_id then
      return jsonb_build_object('status', 'conflict');
    end if;
    return jsonb_build_object('status', v_ledger.state, 'result', v_ledger.result);
  end if;

  if v_session.status <> 'active' then
    return jsonb_build_object('status', 'conflict');
  end if;

  begin
    v_focus := coalesce(nullif(v_session.focus, ''), '{}')::jsonb;
  exception when others then
    v_focus := '{}'::jsonb;
  end;

  insert into public.new_words_completion_effects (
    session_id, user_id, language_profile_id, completion_id, result, effect_plan, state
  ) values (
    v_session.id, v_authenticated_user_id, p_language_profile_id, p_client_completion_id, p_result, p_effects_plan, 'effects_pending'
  );

  update public.practice_sessions
     set focus = (v_focus || jsonb_build_object(
           'completionId', p_client_completion_id,
           'result', p_result,
           'expandedSenses', p_new_senses_added,
           'effectsState', 'effects_pending'
         ))::text,
         ended_at = p_ended_at,
         duration_seconds = greatest(0, p_duration_seconds),
         presentation_count = greatest(0, p_sentence_count),
         correct_count = greatest(0, p_correct_count),
         incorrect_count = greatest(0, p_sentence_count - p_correct_count),
         score = p_score,
         updated_at = p_ended_at
   where id = v_session.id;

  return jsonb_build_object('status', 'effects_pending', 'result', p_result);
end;
$$;

drop function if exists public.finalize_new_words_completion_effects(text, uuid, uuid, text);

create or replace function public.finalize_new_words_completion_effects(
  p_session_id text,
  p_language_profile_id uuid,
  p_client_completion_id text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_authenticated_user_id uuid;
  v_session public.practice_sessions%rowtype;
  v_ledger public.new_words_completion_effects%rowtype;
  v_user public.users%rowtype;
  v_focus jsonb;
  v_plan jsonb;
  v_achievement jsonb;
  v_quest jsonb;
  v_achievement_key text;
  v_quest_key text;
  v_quest_keys jsonb;
  v_base_xp integer;
  v_achievement_xp integer;
  v_quest_amount integer;
  v_quest_total integer := 0;
  v_xp_delta integer := 0;
  v_inserted integer;
  v_now timestamptz := now();
begin
  v_authenticated_user_id := public.current_user_id();
  if v_authenticated_user_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- Sempre trava sessão antes do ledger, a mesma ordem usada pela claim.
  -- Ownership do perfil, sessão e tipo é validado antes de qualquer lock.
  select ps.* into v_session
    from public.practice_sessions ps
    join public.language_profiles lp
      on lp.id = ps.language_profile_id
     and lp.user_id = v_authenticated_user_id
   where (ps.id::text = p_session_id or ps.legacy_id = p_session_id)
     and ps.user_id = v_authenticated_user_id
     and ps.language_profile_id = p_language_profile_id
     and ps.type = 'new_words'
   for update of ps;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_ledger
    from public.new_words_completion_effects
   where session_id = v_session.id
     and user_id = v_authenticated_user_id
     and language_profile_id = p_language_profile_id
   for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_ledger.completion_id <> p_client_completion_id then
    return jsonb_build_object('status', 'conflict');
  end if;
  if v_ledger.state = 'effects_completed' then
    return jsonb_build_object('status', 'effects_completed', 'result', v_ledger.result);
  end if;

  select * into v_user from public.users where id = v_authenticated_user_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  v_plan := v_ledger.effect_plan;
  v_base_xp := least(20, greatest(0, coalesce((v_plan #>> '{baseXp,amount}')::integer, 0)));
  v_achievement_xp := least(25, greatest(0, coalesce((v_plan ->> 'achievementXp')::integer, 0)));
  v_quest_keys := coalesce(v_user.quest_xp_keys, '[]'::jsonb);
  v_xp_delta := v_base_xp;

  for v_achievement in select value from jsonb_array_elements(coalesce(v_plan -> 'achievements', '[]'::jsonb))
  loop
    v_achievement_key := nullif(v_achievement ->> 'key', '');
    if v_achievement_key is null then continue; end if;
    if not v_achievement_key = any (array[
      'first_conversation', 'conversations_10', 'conversations_50', 'words_25', 'words_200',
      'consolidated_50', 'streak_3', 'streak_7', 'streak_30', 'training_score_90',
      'new_words_25', 'senses_5', 'simulation_first', 'focus_practice', 'comeback'
    ]) then continue; end if;
    insert into public.engagement_achievements (user_id, achievement_key, payload)
      values (v_authenticated_user_id, v_achievement_key, jsonb_build_object('completion_id', p_client_completion_id))
      on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 1 then
      v_xp_delta := v_xp_delta + v_achievement_xp;
      insert into public.app_events (user_id, event_name, payload)
        values (v_authenticated_user_id, 'achievement_unlocked', jsonb_build_object(
          'achievement_key', v_achievement_key,
          'completion_id', p_client_completion_id,
          'effect_key', 'achievement:' || v_achievement_key
        )) on conflict do nothing;
      insert into public.app_events (user_id, event_name, payload)
        values (v_authenticated_user_id, 'xp_awarded', jsonb_build_object(
          'amount', v_achievement_xp,
          'reason', 'achievement:' || v_achievement_key,
          'key', 'achievement:' || v_achievement_key,
          'completion_id', p_client_completion_id,
          'effect_key', 'achievement_xp:' || v_achievement_key
        )) on conflict do nothing;
    end if;
  end loop;

  for v_quest in select value from jsonb_array_elements(coalesce(v_plan -> 'questAwards', '[]'::jsonb))
  loop
    v_quest_key := nullif(v_quest ->> 'key', '');
    if v_quest_key is null or split_part(v_quest_key, ':', 2) <> (v_plan #>> '{feedback,dateKey}') then continue; end if;
    v_quest_amount := case split_part(v_quest_key, ':', 1)
      when 'finish_conversation' then 10
      when 'finish_training' then 10
      when 'sharp_training' then 15
      when 'learn_words' then 10
      when 'practice_minutes' then 15
      when 'clear_queue' then 15
      else 0
    end;
    if v_quest_amount <= 0 then continue; end if;
    if v_quest_key is null or v_quest_keys ? v_quest_key then continue; end if;
    v_quest_keys := v_quest_keys || jsonb_build_array(v_quest_key);
    v_quest_total := v_quest_total + v_quest_amount;
  end loop;
  v_xp_delta := v_xp_delta + v_quest_total;

  update public.users
     set xp_total = coalesce(xp_total, 0) + v_xp_delta,
         quest_xp_keys = (
           select coalesce(jsonb_agg(value order by position), '[]'::jsonb)
             from (
               select value, position
                 from jsonb_array_elements(v_quest_keys)
                with ordinality as keys(value, position)
                order by position desc
                limit 400
             ) recent
         )
   where id = v_authenticated_user_id;

  if v_base_xp > 0 then
    insert into public.app_events (user_id, event_name, payload)
      values (v_authenticated_user_id, 'xp_awarded', jsonb_build_object(
        'amount', v_base_xp,
        'reason', coalesce(v_plan #>> '{baseXp,reason}', 'new_words'),
        'key', 'new_words:' || v_session.id::text,
        'completion_id', p_client_completion_id,
        'effect_key', 'base_xp'
      )) on conflict do nothing;
  end if;

  if v_quest_total > 0 then
    insert into public.app_events (user_id, event_name, payload)
      values (v_authenticated_user_id, 'xp_awarded', jsonb_build_object(
        'amount', v_quest_total,
        'reason', 'quests',
        'completion_id', p_client_completion_id,
        'effect_key', 'quest_xp'
      )) on conflict do nothing;
  end if;

  update public.daily_feedbacks
     set new_words_count = coalesce(new_words_count, 0)
       + least(
           greatest(0, coalesce(v_session.selected_word_count, 0)),
           greatest(0, coalesce((v_plan #>> '{feedback,wordCount}')::integer, 0))
         )
   where user_id = v_authenticated_user_id
     and language_profile_id = p_language_profile_id
     and to_char(date at time zone coalesce(v_plan #>> '{feedback,timeZone}', 'UTC'), 'YYYY-MM-DD')
       = v_plan #>> '{feedback,dateKey}';

  insert into public.app_events (user_id, event_name, payload)
    values (v_authenticated_user_id, 'new_words_session_completed',
      coalesce(v_plan -> 'completionEvent', '{}'::jsonb) || jsonb_build_object(
        'completion_id', p_client_completion_id,
        'effect_key', 'completion_event'
      )) on conflict do nothing;

  begin
    v_focus := coalesce(nullif(v_session.focus, ''), '{}')::jsonb;
  exception when others then
    v_focus := '{}'::jsonb;
  end;

  update public.new_words_completion_effects
     set state = 'effects_completed', completed_at = v_now, updated_at = v_now
   where session_id = v_session.id;

  update public.practice_sessions
     set focus = (v_focus || jsonb_build_object('completed', true, 'effectsState', 'effects_completed'))::text,
         status = 'completed',
         updated_at = v_now
   where id = v_session.id;

  return jsonb_build_object('status', 'effects_completed', 'result', v_ledger.result);
end;
$$;

alter function public.claim_new_words_completion(text, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, integer, jsonb) owner to postgres;
revoke all on function public.claim_new_words_completion(text, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, integer, jsonb) from public, anon, authenticated;
grant execute on function public.claim_new_words_completion(text, uuid, text, jsonb, timestamptz, integer, integer, integer, numeric, integer, jsonb) to authenticated;

alter function public.finalize_new_words_completion_effects(text, uuid, text) owner to postgres;
revoke all on function public.finalize_new_words_completion_effects(text, uuid, text) from public, anon, authenticated;
grant execute on function public.finalize_new_words_completion_effects(text, uuid, text) to authenticated;
