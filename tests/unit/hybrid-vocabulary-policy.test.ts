import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
const list = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ listRecordsWhereAll: list }) }));
import { conversationVocabularyPolicy } from '@/lib/learning/conversation-vocabulary-policy';
const conversation = { id: 'conversation', fields: { user_id: 'owner', language_profile_id: 'profile' } };
beforeEach(() => list.mockReset());
it('defaults missing/malformed policy to legacy and filters the authoritative scope', async () => {
  list.mockResolvedValue([{fields:{configuration_json:'{bad'}}]);
  expect(await conversationVocabularyPolicy(conversation)).toBe('legacy');
  expect(list).toHaveBeenCalledWith('practiceSessions', [
    {field:'conversation_id',value:'conversation'}, {field:'user_id',value:'owner'}, {field:'language_profile_id',value:'profile'}]);
});
it('recognizes only the exact creation-time policy marker', async () => {
  list.mockResolvedValue([{fields:{configuration_json:JSON.stringify({vocabularyPolicy:'word-count-new-only-v1'})}}]);
  expect(await conversationVocabularyPolicy(conversation)).toBe('word-count-new-only-v1');
});
it('extends atomic creation without modifying old rows or ownership/active-conversation checks', () => {
  const source = readFileSync('supabase/migrations/20261019164321_hybrid_conversation_vocabulary_policy.sql','utf8');
  expect(source).toContain("p_fields := p_fields - '_vocabulary_policy'");
  expect(source).toContain("or v_vocabulary_model is distinct from 'surface-v1'");
  expect(source).toContain("jsonb_build_object('vocabularyPolicy','word-count-new-only-v1')");
  expect(source).not.toMatch(/update public\.(conversations|practice_sessions)/i);
  expect(source).toContain('where id=public.current_user_id() for update');
  expect(source.indexOf("c.status='active'")).toBeLessThan(source.indexOf('insert into public.practice_sessions'));
});
