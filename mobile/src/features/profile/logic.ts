export function adjustReminderHour(hour: number, change: -1 | 1) {
  return (hour + change + 24) % 24;
}

export function matchesConfirmationPhrase(value: string, expected: string) {
  return value.trim() === expected;
}
