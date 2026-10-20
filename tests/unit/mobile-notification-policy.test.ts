import { describe, expect, it } from 'vitest';

import { notificationRoute, shouldScheduleReminder } from '../../mobile/src/notifications/policy';

describe('mobile notification policy', () => {
  it('suppresses today’s reminder after practice and restores it on the next day', () => {
    expect(shouldScheduleReminder({ practicedToday: true, day: '2026-09-07' }, '2026-09-07')).toBe(false);
    expect(shouldScheduleReminder({ practicedToday: true, day: '2026-09-07' }, '2026-09-08')).toBe(true);
    expect(shouldScheduleReminder({ practicedToday: false, day: '2026-09-08' }, '2026-09-08')).toBe(true);
  });

  it('only accepts the home route from Talkito reminder notifications', () => {
    expect(notificationRoute({ route: '/home', kind: 'daily-practice-reminder' })).toBe('/home');
    expect(notificationRoute({ route: '/home', kind: 'reminder-test' })).toBe('/home');
    expect(notificationRoute({ route: '/profile', kind: 'daily-practice-reminder' })).toBeNull();
    expect(notificationRoute({ route: '/home', kind: 'unknown' })).toBeNull();
  });
});
