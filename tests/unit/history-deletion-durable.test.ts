import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const migrationPath = path.join(root, 'supabase/migrations/0017_learning_history_delete.sql');
const account = fs.readFileSync(path.join(root, 'lib/learning/account.ts'), 'utf8');
const client = fs.readFileSync(path.join(root, 'lib/supabase/client.ts'), 'utf8');

describe('durable learning-history deletion boundary', () => {
  it('uses one database RPC instead of direct deletes on private attempts', () => {
    expect(client).toContain('deleteLearningHistoryDurably');
    expect(client).toContain("db.rpc('delete_learning_history_durable'");
    expect(account).toContain('client.deleteLearningHistoryDurably({');
    expect(account).not.toContain('["flashcardAttempts", data.flashcardAttempts]');
  });

  it('requires an authenticated owner, phrase and unexpired challenge', () => {
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, 'utf8').toLowerCase();
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = pg_catalog, public');
    expect(sql).toContain("if v_user_id is null then raise exception 'authentication required'");
    expect(sql).toContain("if p_confirmation_phrase <> 'limpar historico'");
    expect(sql).toContain("payload->>'token'=p_confirmation_token");
    expect(sql).toContain("payload->>'language_profile_id'=p_language_profile_id::text");
    expect(sql).toContain("(payload->>'expiresat')::numeric");
    expect(sql).toContain('for update');
  });

  it('deletes scoped children and preserves public access boundaries', () => {
    const sql = fs.readFileSync(migrationPath, 'utf8').toLowerCase();
    for (const table of ['flashcard_attempts', 'word_senses', 'flashcards', 'word_occurrences', 'word_usage_summaries', 'corrections', 'messages', 'practice_sessions', 'conversations', 'daily_feedbacks', 'words', 'topics', 'app_events']) {
      expect(sql).toContain(`delete from public.${table}`);
    }
    expect(sql).toContain('revoke all on function public.delete_learning_history_durable(uuid,text,text) from public, anon');
    expect(sql).toContain('grant execute on function public.delete_learning_history_durable(uuid,text,text) to authenticated');
    expect(sql).not.toMatch(/delete from public\.(users|language_profiles|ai_provider_settings|voice_provider_settings|push_subscriptions|engagement_achievements)/);
  });
});
