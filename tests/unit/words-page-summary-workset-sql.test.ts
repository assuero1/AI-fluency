import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/0016_words_page_summary_workset.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(root, 'supabase/rollbacks/0016_words_page_summary_workset.down.sql'), 'utf8');

describe('0016 words summary working set', () => {
  it('replaces only the words page RPC and preserves its grants', () => {
    expect(migration.match(/create or replace function public\./g)).toHaveLength(1);
    expect(migration).toContain('create or replace function public.get_words_page_v2(');
    expect(migration).toContain('revoke all on function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) from public, anon;');
    expect(migration).toContain('grant execute on function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) to authenticated;');
    expect(migration).not.toMatch(/create\s+(extension|table|index)\b/i);
  });

  it('keeps one-pass materialization without carrying the complete words row', () => {
    const summaryStart = migration.indexOf('summary_raw as materialized');
    const summaryEnd = migration.indexOf('summary_scored as materialized', summaryStart);
    const summaryRaw = migration.slice(summaryStart, summaryEnd);
    expect(summaryStart).toBeGreaterThan(0);
    expect(summaryRaw).not.toContain('w.*');
    expect(summaryRaw).toContain('w.first_used_at');
    expect(summaryRaw).toContain('w.leech_flagged_at');
    expect(migration).toContain('summary_scored as materialized');
    expect(migration).toContain('summary_enriched as materialized');
  });

  it('has a transactional down that restores the 0015 wide summary definition', () => {
    expect(rollback).toMatch(/^begin;[\s\S]*commit;\s*$/);
    expect(rollback).toContain('summary_raw as materialized (\n    select\n      w.*,');
    expect(rollback).toContain('grant execute on function public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz) to authenticated;');
    expect(rollback).not.toMatch(/\b(drop|cascade)\b/i);
  });
});
