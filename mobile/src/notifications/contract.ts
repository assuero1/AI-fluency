export const REMINDER_CHANNEL_ID = 'practice-reminders';

export function buildDailyReminderTrigger(hour: number) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError('O horário do lembrete deve estar entre 0 e 23.');
  }
  return {
    type: 'daily' as const,
    channelId: REMINDER_CHANNEL_ID,
    hour,
    minute: 0,
  };
}
