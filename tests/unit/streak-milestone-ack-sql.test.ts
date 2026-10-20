import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../supabase/migrations/0014_streak_milestone_ack.sql', import.meta.url), 'utf8').toLowerCase();

describe('streak milestone acknowledgment SQL', () => {
  it('locks the authenticated user and deduplicates a scoped day/profile/milestone event', () => {
    expect(sql).toContain('security definer');
    expect(sql).toContain('where id=v_user_id for update');
    expect(sql).toContain('id=p_language_profile_id and user_id=v_user_id');
    expect(sql).toContain("'streak_milestone:'||v_user_id::text||':'||p_language_profile_id::text||':'||v_day||':'||p_milestone::text");
    expect(sql).toContain('on conflict(legacy_id) do nothing');
    expect(sql).not.toContain('update public.users set milestone_seen');
    expect(sql).toContain('p.id=u.active_language_id and p.user_id=u.id');
    expect(sql).toContain("'streak_milestone_legacy_backfill:'");
    expect(sql).toContain('grant execute on function public.ack_streak_milestone(uuid,integer) to authenticated');
  });
});
