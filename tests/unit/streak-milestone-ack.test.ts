import { describe, expect, it, vi } from 'vitest';

import { acknowledgeStreakMilestone, acknowledgedMilestonesForProfile, nextUnacknowledgedStreakMilestone } from '../../lib/learning/streak-milestone-ack';
import { createMilestoneAckClient } from '../../mobile/src/features/gamification/milestone-ack-client';

describe('streak milestone acknowledgment', () => {
  it('keeps legacy-backfill and current events scoped to their owning profiles', () => {
    expect(nextUnacknowledgedStreakMilestone(7, [3, 7])).toBeNull();
    expect(nextUnacknowledgedStreakMilestone(14, [3, 7])).toBe(14);
    const events = [
      { event_name: 'streak_milestone_acknowledged', payload: JSON.stringify({ language_profile_id: 'a', streak: 3, source: 'legacy_backfill' }) },
      { event_name: 'streak_milestone_acknowledged', payload: { language_profile_id: 'a', streak: 7 } },
    ];
    expect(acknowledgedMilestonesForProfile(events, 'a')).toEqual([3, 7]);
    expect(acknowledgedMilestonesForProfile(events, 'b')).toEqual([]);
    expect(nextUnacknowledgedStreakMilestone(7, acknowledgedMilestonesForProfile(events, 'b'))).toBe(3);
    const withProfileBEvent = [...events, { event_name: 'streak_milestone_acknowledged', payload: { language_profile_id: 'b', streak: 3 } }];
    expect(acknowledgedMilestonesForProfile(withProfileBEvent, 'b')).toEqual([3]);
    expect(nextUnacknowledgedStreakMilestone(7, acknowledgedMilestonesForProfile(withProfileBEvent, 'b'))).toBe(7);
  });
  it('coalesces concurrent authoritative calls and returns an already acknowledged milestone on reentry', async () => {
    let updates = 0;
    let events = 0;
    const rpc = vi.fn(async (): Promise<{ status: 'acknowledged' | 'already_acknowledged'; milestone: number; day: string }> => { updates += 1; events += 1; return { status: 'acknowledged', milestone: 7, day: '2026-09-12' }; });
    const identity = { userId: 'u1', profileId: 'p1', day: '2026-09-12', milestone: 7 };
    const [first, second] = await Promise.all([
      acknowledgeStreakMilestone(identity, { rpc }),
      acknowledgeStreakMilestone(identity, { rpc }),
    ]);
    expect(first).toEqual(second);
    expect(rpc).toHaveBeenCalledOnce();
    expect({ updates, events }).toEqual({ updates: 1, events: 1 });

    rpc.mockResolvedValueOnce({ status: 'already_acknowledged', milestone: 7, day: '2026-09-12' });
    await expect(acknowledgeStreakMilestone(identity, { rpc })).resolves.toMatchObject({ status: 'already_acknowledged' });
  });

  it('releases a failed client acknowledgment for retry and never reopens after success', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);
    const identity = { userId: 'u', profileId: 'p', day: '2026-09-12', milestone: 3 };
    const client = createMilestoneAckClient(request);
    await expect(client.acknowledge(identity)).resolves.toBe(false);
    expect(client.getSnapshot()).toMatchObject({ busy: false, acknowledged: false, error: 'offline' });
    await expect(client.acknowledge(identity)).resolves.toBe(true);
    await expect(client.acknowledge(identity)).resolves.toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('locks two synchronous client presses and hides the modal after the authoritative response', async () => {
    let resolve!: () => void;
    const request = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    const identity = { userId: 'u', profileId: 'p', day: '2026-09-12', milestone: 3 };
    const client = createMilestoneAckClient(request);
    const first = client.acknowledge(identity);
    const second = client.acknowledge(identity);
    expect(request).toHaveBeenCalledOnce();
    await expect(second).resolves.toBe(false);
    resolve();
    await expect(first).resolves.toBe(true);
    expect(client.getSnapshot()).toEqual({ busy: false, acknowledged: true, error: null });
  });

  it('acknowledges 3 then 7 and a new profile in the same mounted controller', async () => {
    const request = vi.fn(async () => undefined);
    const client = createMilestoneAckClient(request);
    const three = { userId: 'u', profileId: 'a', day: '2026-09-12', milestone: 3 };
    const seven = { ...three, milestone: 7 };
    const profileB = { ...three, profileId: 'b' };
    await expect(client.acknowledge(three)).resolves.toBe(true);
    await expect(client.acknowledge(three)).resolves.toBe(false);
    await expect(client.acknowledge(seven)).resolves.toBe(true);
    await expect(client.acknowledge(profileB)).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(3);
  });
});
