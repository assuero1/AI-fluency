import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = fs.readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations/0015_words_page_v2.sql'), 'utf8');
const pgTap = fs.readFileSync(path.resolve(import.meta.dirname, '../../supabase/tests/0015_words_page_v2.sql'), 'utf8');

describe('words page v2 SQL boundary', () => {
  it('derives tenant identity, verifies profile ownership and exposes no caller-controlled user id', () => {
    expect(migration).toContain('security definer');
    expect(migration).toContain('v_user_id uuid := public.current_user_id()');
    expect(migration).toMatch(/language_profiles[\s\S]*id = p_language_profile_id and user_id = v_user_id/);
    expect(migration).not.toContain('p_user_id');
    expect(migration).toContain('revoke all on function public.get_words_page_v2');
    expect(migration).toContain('grant execute on function public.get_words_page_v2');
  });

  it('limits indexed word ids before joining or enriching usage rows', () => {
    expect(migration).toContain("v_page_size integer := greatest(1, least(20");
    const pageIds = migration.indexOf('page_word_ids as materialized');
    const earlyLimit = migration.indexOf('limit v_page_size', pageIds);
    const pageUsage = migration.indexOf('page_usage_by_word as materialized');
    const pageEnriched = migration.indexOf('page_enriched as materialized');
    expect(pageIds).toBeGreaterThan(0);
    expect(earlyLimit).toBeGreaterThan(pageIds);
    expect(pageUsage).toBeGreaterThan(earlyLimit);
    expect(pageEnriched).toBeGreaterThan(pageUsage);
    expect(migration.slice(pageIds, earlyLimit)).not.toContain('join public.word_usage_summaries');
    expect(migration).not.toMatch(/usage_by_word as materialized[\s\S]*raw_words as materialized[\s\S]*limit v_page_size/);
    expect(migration).toMatch(/order by coalesce\(w\.last_used_at, w\.first_used_at, '-infinity'::timestamptz\) desc, w\.id asc[\s\S]*limit v_page_size/);
    expect(migration).toContain("when 'recent'");
    expect(migration).toContain("when 'review'");
    expect(migration).toContain("when 'corrected'");
  });

  it('escapes LIKE metacharacters while retaining the trigram-indexable expression', () => {
    expect(migration).toContain("v_query_pattern text := replace(replace(replace(v_query, E'\\\\', E'\\\\\\\\'), '%', E'\\\\%'), '_', E'\\\\_')");
    expect(migration).toMatch(/talkito_words_search_document\(w\.display_text, w\.lemma, w\.translation\)[\s\S]*like '%' \|\| v_query_pattern \|\| '%' escape E'\\\\'/);
    expect(pgTap).toContain("literal percent search");
    expect(pgTap).toContain("literal underscore search");
    expect(pgTap).toContain("literal backslash search");
  });

  it('preserves the web contract for stored total uses versus derived correct uses', () => {
    expect(migration).toMatch(/greatest\(coalesce\(w\.total_uses, 0\), coalesce\(u\.aggregated_uses, 0\)\)::integer as correct_uses/);
    expect(migration).toMatch(/coalesce\(w\.total_uses, u\.aggregated_uses, 0\)::integer as resolved_total_uses/);
    expect(migration).toContain("'totalUses', w.resolved_total_uses");
    expect(migration).toContain('coalesce(sum(resolved_total_uses), 0)::integer as total_uses');
  });

  it('ships scope, sort, aggregate and accent-aware search indexes', () => {
    expect(migration).toContain('words_owner_profile_used_page_idx');
    expect(migration).toContain('word_usage_owner_word_aggregate_idx');
    expect(migration).toContain('words_search_document_trgm_idx');
    expect(migration).toContain('words_owner_profile_review_due_idx');
    expect(migration).toContain('word_usage_owner_corrected_idx');
    expect(migration).toContain('word_usage_owner_observed_idx');
    expect(migration).toContain('extensions.gin_trgm_ops');
    expect(migration).toContain('extensions.unaccent');
    expect(migration).toMatch(/words_owner_profile_used_page_idx[\s\S]*\(user_id, language_profile_id, \(coalesce\(last_used_at, first_used_at, '-infinity'::timestamptz\)\) desc, id asc\)/);
  });

  it('ships a rollback-only pgTAP with two tenants and real 45/10000 boundaries', () => {
    expect(pgTap).toContain('generate_series(1,45)');
    expect(pgTap).toContain('generate_series(1,10000)');
    expect(pgTap).toContain('set local role authenticated');
    expect(pgTap).toContain('profile not found');
    expect(pgTap).toContain('rollback;');
  });
});
