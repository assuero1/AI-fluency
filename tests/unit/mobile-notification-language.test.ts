import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  values: new Map<string, string>(), schedule: vi.fn(async (_request: unknown) => 'new-id'), cancel: vi.fn(),
  owner: 'owner-a', native: 'es' as 'pt-BR' | 'es' | 'en',
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => mocks.values.get(key) ?? null,
  setItem: async (key: string, value: string) => { mocks.values.set(key, value); },
  removeItem: async (key: string) => { mocks.values.delete(key); },
  multiSet: async (entries: [string, string][]) => { entries.forEach(([key, value]) => mocks.values.set(key, value)); },
} }));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ granted: true }), scheduleNotificationAsync: mocks.schedule,
  cancelScheduledNotificationAsync: mocks.cancel, setNotificationChannelAsync: vi.fn(),
  AndroidImportance: { DEFAULT: 3 }, IosAuthorizationStatus: { PROVISIONAL: 3 },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../../mobile/src/api/query-keys', () => ({ learningScopeController: { getSnapshot: () => ({ scope: { userId: mocks.owner, nativeLanguageCode: mocks.native } }) } }));
vi.mock('../../mobile/src/notifications/contract', () => ({ REMINDER_CHANNEL_ID: 'daily', buildDailyReminderTrigger: (hour: number) => ({ hour }) }));
vi.mock('../../mobile/src/notifications/policy', () => ({ localDayStamp: () => '2026-10-10', shouldScheduleReminder: (state: { practicedToday: boolean; day: string }, today: string) => state.day !== today || !state.practicedToday }));
import { restoreDailyReminder } from '../../mobile/src/notifications/reminder';

describe('reminder language changes', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.values.clear(); mocks.native = 'es'; mocks.owner = 'owner-a'; });
  it('does not recreate a reminder after practice when the UI language changes', async () => {
    mocks.values.set('@talkito/daily-reminder-practice', JSON.stringify({ ownerId: 'owner-a', practicedToday: true, day: '2026-10-10' }));
    expect(await restoreDailyReminder(19)).toBe('disabled');
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
  it('ignores practice cached by another account on the same device', async () => {
    mocks.values.set('@talkito/daily-reminder-practice', JSON.stringify({ ownerId: 'other-owner', practicedToday: true, day: '2026-10-10' }));
    expect(await restoreDailyReminder(19)).toBe('scheduled');
    expect(mocks.schedule).toHaveBeenCalledTimes(1);
  });
  it('replaces the pending reminder with exactly one in the current native language', async () => {
    mocks.values.set('@talkito/daily-reminder-id', 'old-id');
    expect(await restoreDailyReminder(19)).toBe('scheduled');
    expect(mocks.cancel).toHaveBeenCalledWith('old-id');
    expect(mocks.schedule).toHaveBeenCalledTimes(1);
    expect(mocks.schedule.mock.calls[0]?.[0]).toMatchObject({ content: { title: 'Hora de practicar con Talkito 🦎' } });
  });
});
