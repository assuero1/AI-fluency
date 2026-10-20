export function shiftCalendarMonth(month: string, delta: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatPracticeDuration(seconds: number, locale = 'pt-BR') {
  const minutes = Math.round(seconds / 60);
  const number = new Intl.NumberFormat(locale);
  return minutes < 60 ? `${number.format(minutes)} min` : `${number.format(Math.floor(minutes / 60))}h ${number.format(minutes % 60)}min`;
}

export function calendarMonthForDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 7) : undefined;
}

export function calendarDayRouteParams(date: string, month?: string) {
  return { date, month: /^\d{4}-\d{2}$/.test(month ?? '') ? month! : calendarMonthForDate(date)! };
}

export async function runSingleFlight<T>(
  lock: { current: boolean },
  action: () => Promise<T>,
): Promise<T | undefined> {
  if (lock.current) return undefined;
  lock.current = true;
  try {
    return await action();
  } finally {
    lock.current = false;
  }
}

export function calendarDayPresentation(input: {
  hasFeedback: boolean;
  conversationCount: number;
  suggestionCount: number;
  recurringErrorCount: number;
}) {
  return {
    feedback: input.hasFeedback ? 'populated' as const : 'empty' as const,
    conversations: input.conversationCount > 0 ? 'populated' as const : 'empty' as const,
    suggestions: input.suggestionCount > 0 ? 'populated' as const : 'empty' as const,
    rhythm: input.hasFeedback && input.recurringErrorCount === 0 ? 'good' as const : input.hasFeedback ? 'needs-focus' as const : null,
  };
}
