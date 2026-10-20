import { createTenantScopedOperationLock } from './tenant-operation-lock';
import { STREAK_MILESTONES } from './streak';

export type MilestoneAckIdentity = { userId: string; profileId: string; day: string; milestone: number };
export type MilestoneAckResult = { status: 'acknowledged' | 'already_acknowledged'; milestone: number; day: string };

const serverAckLock = createTenantScopedOperationLock<MilestoneAckResult>();

export function acknowledgeStreakMilestone(
  identity: MilestoneAckIdentity,
  dependencies: { rpc: (identity: MilestoneAckIdentity) => Promise<MilestoneAckResult> },
) {
  const key = `${identity.userId}:${identity.profileId}:${identity.day}:${identity.milestone}`;
  return serverAckLock.run(key, () => dependencies.rpc(identity));
}

export function nextUnacknowledgedStreakMilestone(streak: number, acknowledged: Iterable<number>) {
  const seen = new Set(acknowledged);
  return STREAK_MILESTONES.find((milestone) => milestone <= streak && !seen.has(milestone)) ?? null;
}

export function acknowledgedMilestonesForProfile(
  events: Array<{ event_name?: string; payload?: unknown }>,
  profileId: string,
) {
  return [...new Set(events
    .filter((event) => event.event_name === 'streak_milestone_acknowledged')
    .map((event) => milestonePayload(event.payload))
    .filter((payload) => payload?.language_profile_id === profileId)
    .map((payload) => Number(payload?.streak))
    .filter((milestone) => STREAK_MILESTONES.includes(milestone as typeof STREAK_MILESTONES[number]))
  )];
}

function milestonePayload(value: unknown): { language_profile_id?: string; streak?: number } | null {
  if (value && typeof value === 'object') return value as { language_profile_id?: string; streak?: number };
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value) as { language_profile_id?: string; streak?: number }; }
  catch { return null; }
}
