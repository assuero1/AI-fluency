import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const up = fs.readFileSync(path.join(root, 'supabase/migrations/0015_words_page_v2.sql'), 'utf8');
const downPath = path.join(root, 'supabase/rollbacks/0015_words_page_v2.down.sql');
const conventionPath = path.join(root, 'supabase/rollbacks/README.md');

const functions = [
  'public.get_words_page_v2(uuid,text,text,integer,integer,timestamptz)',
  'public.talkito_words_normalize(text)',
  'public.talkito_words_search_document(text,text,text)',
  'public.talkito_try_jsonb(text)',
  'public.talkito_valid_timezone(text)',
  'public.talkito_word_strength_score(integer,integer,timestamptz,integer,integer,text,integer,timestamptz)',
];

const indexes = [
  'public.words_owner_profile_used_page_idx',
  'public.words_search_document_trgm_idx',
  'public.words_owner_profile_review_due_idx',
  'public.word_usage_owner_word_aggregate_idx',
  'public.word_usage_owner_corrected_idx',
  'public.word_usage_owner_observed_idx',
  'public.practice_sessions_owner_profile_started_idx',
];

describe('0015 explicit rollback', () => {
  it('has a documented, separate down migration', () => {
    expect(fs.existsSync(downPath)).toBe(true);
    expect(fs.existsSync(conventionPath)).toBe(true);
  });

  it('drops the UP inventory 1:1 with exact signatures and IF EXISTS', () => {
    const down = fs.readFileSync(downPath, 'utf8');
    expect(up.match(/create or replace function public\./g)).toHaveLength(functions.length);
    expect(up.match(/create index if not exists /g)).toHaveLength(indexes.length);
    for (const signature of functions) {
      expect(down).toContain(`drop function if exists ${signature};`);
    }
    for (const index of indexes) {
      expect(down).toContain(`drop index if exists ${index};`);
    }
    expect(down.match(/drop function if exists public\./g)).toHaveLength(functions.length);
    expect(down.match(/drop index if exists public\./g)).toHaveLength(indexes.length);
  });

  it('removes dependants first, is retry-safe and preserves preexisting infrastructure', () => {
    const down = fs.readFileSync(downPath, 'utf8');
    const rpc = down.indexOf(`drop function if exists ${functions[0]}`);
    const firstIndex = down.indexOf(`drop index if exists ${indexes[0]}`);
    const searchIndex = down.indexOf(`drop index if exists ${indexes[1]}`);
    const searchHelper = down.indexOf(`drop function if exists ${functions[2]}`);
    const normalizeHelper = down.indexOf(`drop function if exists ${functions[1]}`);
    expect(rpc).toBeGreaterThan(0);
    expect(firstIndex).toBeGreaterThan(rpc);
    expect(searchIndex).toBeGreaterThan(rpc);
    expect(searchHelper).toBeGreaterThan(searchIndex);
    expect(normalizeHelper).toBeGreaterThan(searchHelper);
    expect(down).toMatch(/^begin;[\s\S]*commit;\s*$/);
    expect(down).not.toMatch(/\bcascade\b/i);
    expect(down).not.toMatch(/drop\s+(extension|table|schema|type)\b/i);
    expect(down).not.toMatch(/^rollback;/m);
  });
});
