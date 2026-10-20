import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const sql = readFileSync('supabase/migrations/20261016155127_surface_vocabulary_conversation_marker.sql', 'utf8');
const previous = readFileSync('supabase/migrations/0026_native_language_context.sql', 'utf8');
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
describe('atomic conversation vocabulary marker', () => {
  it('keeps the two-argument RPC, security, auth and existing-active return before new session insertion', () => {
    expect(sql).toMatch(/create or replace function public\.create_learning_content_context\(p_kind text, p_fields jsonb\)/i);
    expect(sql).toMatch(/security definer\s+set search_path to 'pg_catalog', 'public'/i);
    expect(sql).toContain('where id=public.current_user_id() for update');
    const active = sql.indexOf("c.status='active'");
    const unchangedReturn = sql.indexOf('return v_row;', active);
    const insert = sql.indexOf('insert into public.practice_sessions', unchangedReturn);
    expect(active).toBeGreaterThan(0); expect(unchangedReturn).toBeGreaterThan(active); expect(insert).toBeGreaterThan(unchangedReturn);
    expect(sql.slice(active, unchangedReturn)).not.toContain('v_vocabulary_model');
    expect(sql).not.toMatch(/update public\.(conversations|practice_sessions)/i);
  });
  it('accepts only the internal exact conversation hint, removes it before dynamic columns, and marks only the atomic new session', () => {
    expect(sql).toContain(`if p_kind <> 'conversations' or p_fields->'_vocabulary_model' is distinct from '"surface-v1"'::jsonb then`);
    expect(sql).toContain("raise exception 'invalid_vocabulary_model' using errcode='22023'");
    expect(sql.indexOf("p_fields := p_fields - '_vocabulary_model'")).toBeLessThan(sql.indexOf('from jsonb_object_keys(p_fields)'));
    const insertion = sql.slice(sql.indexOf('insert into public.practice_sessions'));
    expect(insertion).toContain("case when v_vocabulary_model='surface-v1' then jsonb_build_object('vocabularyModel','surface-v1') else '{}'::jsonb end");
    expect(insertion).toContain("'interactionMode'"); expect(insertion).toContain("'targetUserMessageCount'"); expect(insertion).toContain("'huntWordCount'");
  });
  it('changes no existing RPC behavior apart from the hint and new-session configuration', () => {
    const oldBody = previous.match(/create or replace function public\.create_learning_content_context[\s\S]*?as \$\$([\s\S]*?)\$\$;/i)![1];
    const body = sql.match(/as \$function\$([\s\S]*?)\$function\$/i)![1]
      .replace(' v_vocabulary_model text;', '')
      .replace(/  -- This hint belongs[\s\S]*?p_fields := p_fields - '_vocabulary_model';\n/, '')
      .replace(/\n        \|\| case when v_vocabulary_model='surface-v1' then jsonb_build_object\('vocabularyModel','surface-v1'\) else '\{\}'::jsonb end/, '');
    expect(normalize(body)).toBe(normalize(oldBody));
  });
});
