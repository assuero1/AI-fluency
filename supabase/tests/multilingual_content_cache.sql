-- Requires native_language_context.sql fixtures in an enclosing rollback.
do $$
declare v_user uuid:=current_setting('talkito.qa.user')::uuid; v_profile uuid:=current_setting('talkito.qa.profile')::uuid;
begin
  insert into public.new_words_content_inventory(user_id,language_profile_id,native_language_code,language_code,level,vocabulary_version,lemma,translation,sentences)
  values(v_user,v_profile,'pt-BR','ja','Iniciante',repeat('0',64),'銀行','banco','[]'),
    (v_user,v_profile,'es','ja','Iniciante',repeat('0',64),'銀行','banco financiero','[]'),
    (v_user,v_profile,'en','ja','Iniciante',repeat('0',64),'銀行','bank','[]');
end $$;
set local role authenticated;
do $$
declare v_user uuid:=current_setting('talkito.qa.user')::uuid; v_profile uuid:=current_setting('talkito.qa.profile')::uuid;
  v_session uuid; v_items jsonb; v_pt uuid; v_es uuid; v_en uuid;
begin
  v_pt:=public.claim_new_words_inventory_build(v_profile,'ja','Iniciante',repeat('1',64));
  v_es:=public.claim_new_words_inventory_build_v2(v_profile,'ja','Iniciante',repeat('1',64),'es');
  v_en:=public.claim_new_words_inventory_build_v2(v_profile,'ja','Iniciante',repeat('1',64),'en');
  if v_pt is null or v_es is null or v_en is null or v_pt=v_es or v_es=v_en then raise exception 'Jobs shared native scope'; end if;
  select id into v_session from public.practice_sessions where user_id=v_user and language_profile_id=v_profile and type='new_words' and native_language_code='es' limit 1;
  v_items:=public.reserve_new_words_inventory(v_session,v_profile,'ja','Iniciante',1);
  if jsonb_array_length(v_items)<>0 then raise exception 'Legacy reserve crossed session language'; end if;
  v_items:=public.reserve_new_words_inventory_v2(v_session,v_profile,'ja','Iniciante',1,'es');
  if v_items->0->>'translation'<>'banco financiero' then raise exception 'Inventory crossed native scope'; end if;
end $$;
reset role;
do $$
begin
  if exists(select 1 from public.new_words_generation_jobs j join public.practice_sessions s on s.id=j.session_id
    where s.user_id=current_setting('talkito.qa.user')::uuid and j.native_language_code<>s.native_language_code) then raise exception 'Generation job lost snapshot'; end if;
end $$;
select 'multilingual_cache_passed' as result;
