-- Forward-compatible reversal. Also set NATIVE_LANGUAGE_EXPANSION_ENABLED=false
-- on the server. Keep this backend's snapshot-aware readers/completion RPCs.
-- Never drop multilingual columns/tables or rewrite native preferences/sessions.
begin;
update public.users set native_language_expansion_enabled = false
where native_language_expansion_enabled = true;
commit;
