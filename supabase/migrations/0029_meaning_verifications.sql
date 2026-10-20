begin;
create table if not exists public.meaning_verifications (
  content_key text primary key check (content_key ~ '^[0-9a-f]{64}$'),
  verdict text not null check (verdict in ('valid','invalid','uncertain')),
  reason text not null,
  checked_at timestamptz not null default now(),
  next_review_at timestamptz,
  check ((verdict = 'valid' and next_review_at is null) or (verdict <> 'valid' and next_review_at is not null))
);
alter table public.meaning_verifications enable row level security;
revoke all on public.meaning_verifications from public, anon, authenticated;
grant select, insert, update on public.meaning_verifications to service_role;
commit;
