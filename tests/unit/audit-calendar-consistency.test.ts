import { describe, expect, it } from 'vitest';
import { buildCalendarMonthSnapshot } from '../../lib/learning/feedback';

const now = new Date('2026-10-14T15:00:00Z');
const ended = '2026-10-14T14:00:00Z';
function snapshot(sessions: Array<{ type: string; duration_seconds: number; ended_at?: string; status?: string }>) {
  return buildCalendarMonthSnapshot({
    month: '2026-10', timeZone: 'America/Sao_Paulo', now,
    dailyFeedbacks: [], conversations: [],
    practiceSessions: sessions.map((fields, index) => ({ id: `session-${index}`, fields: { status: 'completed', started_at: ended, ended_at: ended, ...fields } })),
  });
}

describe('audit: calendar reconciles actual practice', () => {
  it('sums raw flashcard seconds before rounding minutes', () => {
    const data = snapshot([{ type: 'flashcards', duration_seconds: 31 }, { type: 'flashcards', duration_seconds: 31 }]);
    expect(data.totalPracticeSeconds).toBe(62);
    expect(data.days[13].flashcardMinutes).toBe(1);
  });
  it('includes flashcard practice in the last seven days', () => {
    expect(snapshot([{ type: 'flashcards', duration_seconds: 600 }]).weekPracticeSeconds).toBe(600);
  });
  it('includes completed new-word practice in totals and daily activity', () => {
    const data = snapshot([{ type: 'new_words', duration_seconds: 600 }]);
    expect(data.totalPracticeSeconds).toBe(600);
    expect(data.weekPracticeSeconds).toBe(600);
    expect(data.days[13].intensity).toBeGreaterThan(0);
    expect(data.days[13].flashcardMinutes).toBe(0);
  });
  it('does not count abandoned, active or duplicate conversation practice sessions', () => {
    const data = snapshot([
      { type: 'new_words', duration_seconds: 600, status: 'active' },
      { type: 'flashcards', duration_seconds: 600, status: 'abandoned' },
      { type: 'conversation', duration_seconds: 600 },
    ]);
    expect(data.totalPracticeSeconds).toBe(0);
    expect(data.weekPracticeSeconds).toBe(0);
    expect(data.days[13].intensity).toBe(0);
  });
  it('keeps rolling week totals independent of the selected calendar month', () => {
    const data = buildCalendarMonthSnapshot({
      month: '2026-10', timeZone: 'America/Sao_Paulo', now: new Date('2026-10-02T15:00:00Z'), dailyFeedbacks: [], conversations: [],
      practiceSessions: [{ id: 'previous-month', fields: { type: 'flashcards', status: 'completed', ended_at: '2026-09-30T15:00:00Z', duration_seconds: 120 } }],
    });
    expect(data.totalPracticeSeconds).toBe(0);
    expect(data.weekPracticeSeconds).toBe(120);
  });
  it('does not include future practice in the trailing week', () => {
    const data = snapshot([{ type: 'flashcards', duration_seconds: 600, ended_at: '2026-10-15T15:00:00Z' }]);
    expect(data.weekPracticeSeconds).toBe(0);
  });
});
