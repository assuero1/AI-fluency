import { describe, expect, it } from 'vitest';

import { adjustReminderHour, matchesConfirmationPhrase } from '../../mobile/src/features/profile/logic';
import { buildDailyReminderTrigger } from '../../mobile/src/notifications/contract';

describe('mobile profile controls', () => {
  it('moves the reminder across midnight in both directions', () => {
    expect(adjustReminderHour(23, 1)).toBe(0);
    expect(adjustReminderHour(0, -1)).toBe(23);
  });

  it('requires the displayed destructive confirmation phrase', () => {
    expect(matchesConfirmationPhrase('  LIMPAR HISTORICO  ', 'LIMPAR HISTORICO')).toBe(true);
    expect(matchesConfirmationPhrase('limpar historico', 'LIMPAR HISTORICO')).toBe(false);
  });

  it('builds a daily reminder using the selected local hour', () => {
    expect(buildDailyReminderTrigger(20)).toEqual({
      type: 'daily',
      channelId: 'practice-reminders',
      hour: 20,
      minute: 0,
    });
    expect(() => buildDailyReminderTrigger(24)).toThrow(RangeError);
  });
});
