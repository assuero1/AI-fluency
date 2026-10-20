export type ReminderPracticeState = {
  practicedToday: boolean;
  day: string;
};

export function localDayStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shouldScheduleReminder(state: ReminderPracticeState, today = localDayStamp()) {
  return state.day !== today || !state.practicedToday;
}

export function notificationRoute(data: unknown): '/home' | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as { route?: unknown; kind?: unknown };
  const knownKind = value.kind === 'daily-practice-reminder' || value.kind === 'reminder-test';
  return knownKind && value.route === '/home' ? '/home' : null;
}
