-- Only newly completed conversations opt in; historical rewards are never replayed.
alter table public.conversations
  add column if not exists completion_effects_pending boolean not null default false;

create or replace function public.award_conversation_xp_once(p_conversation_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := public.current_user_id();
  v_conversation public.conversations%rowtype;
  v_total integer;
  v_key text := 'conversation:' || p_conversation_id::text;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into v_conversation from public.conversations
    where id = p_conversation_id and user_id = v_user_id for update;
  if not found or v_conversation.status is distinct from 'completed' then
    raise exception 'completed conversation not found' using errcode = '42501';
  end if;
  -- Serialize rewards for this user, including simultaneous conversation retries.
  select xp_total into v_total from public.users where id = v_user_id for update;
  if not found then
    raise exception 'user not found' using errcode = '42501';
  end if;
  if exists (select 1 from public.app_events where user_id = v_user_id
    and event_name = 'xp_awarded' and payload->>'key' = v_key) then
    update public.conversations set completion_effects_pending = false where id = p_conversation_id;
    return 0;
  end if;
  if not v_conversation.completion_effects_pending then return 0; end if;

  update public.users set xp_total = coalesce(xp_total, 0) + 25
    where id = v_user_id returning xp_total into v_total;
  insert into public.app_events(user_id, event_name, payload)
    values (v_user_id, 'xp_awarded', jsonb_build_object('amount', 25, 'reason', 'conversation', 'key', v_key));
  -- All three effects commit together; any failure leaves pending available for retry.
  update public.conversations set completion_effects_pending = false where id = p_conversation_id;
  return v_total;
end;
$$;
revoke all on function public.award_conversation_xp_once(uuid) from public, anon;
grant execute on function public.award_conversation_xp_once(uuid) to authenticated;
