import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(new URL('../../supabase/migrations/20261020012305_vocabulary_usage_date_bounds.sql', import.meta.url), 'utf8');

describe('vocabulary usage date bounds RPC', () => {
  it('keeps legacy requests valid and replaces the signature atomically', () => {
    expect(migration).toMatch(/begin;[\s\S]*drop function public\.record_vocabulary_usage_durable\([^;]+jsonb\);[\s\S]*create or replace function/);
    expect(migration).toContain('p_first_used_at timestamptz default null');
    expect(migration).toContain('notify pgrst, \'reload schema\';\ncommit;');
    expect(migration).not.toContain('cascade');
  });

  it('inserts distinct bounds, widens them on retries and rejects reversed dates', () => {
    expect(migration).toContain('p_corrections, coalesce(p_first_used_at, p_used_at), p_used_at, v_senses');
    expect(migration).toContain('first_used_at = least(v_summary.first_used_at, coalesce(p_first_used_at, p_used_at))');
    expect(migration).toContain('last_used_at = greatest(v_summary.last_used_at, p_used_at)');
    expect(migration).toContain('p_first_used_at is not null and p_first_used_at > p_used_at');
  });
});
