import { readFileSync } from 'node:fs';
import { translateUi } from '@talkito/contracts';
import { describe, expect, it } from 'vitest';
import {
  calendarDayPresentation,
  calendarDayRouteParams,
  calendarMonthForDate,
  runSingleFlight,
  shiftCalendarMonth,
} from '../../mobile/src/features/calendar/contract';
import { buildCalendarMonthSnapshot } from '../../lib/learning/feedback';

describe('mobile calendar contract', () => {
  it('atravessa os limites do ano', () => {
    expect(shiftCalendarMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftCalendarMonth('2026-12', 1)).toBe('2027-01');
  });

  it('preserva a chave civil e o mês de entrada na rota dia → volta', () => {
    expect(calendarMonthForDate('2026-01-01')).toBe('2026-01');
    expect(calendarDayRouteParams('2026-01-01', '2025-12')).toEqual({ date: '2026-01-01', month: '2025-12' });
    expect(calendarDayRouteParams('2026-01-01')).toEqual({ date: '2026-01-01', month: '2026-01' });
  });

  it('faz somente uma mutação quando Praticar recebe toque duplo', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const lock = { current: false };
    let calls = 0;
    const action = () => { calls += 1; return pending; };

    const first = runSingleFlight(lock, action);
    const second = runSingleFlight(lock, action);
    expect(calls).toBe(1);
    await expect(second).resolves.toBeUndefined();
    resolve();
    await first;
    await runSingleFlight(lock, async () => { calls += 1; });
    expect(calls).toBe(2);
  });

  it('representa os estados vazio, preenchido, bom ritmo e foco', () => {
    expect(calendarDayPresentation({ hasFeedback: false, conversationCount: 0, suggestionCount: 0, recurringErrorCount: 0 })).toEqual({
      feedback: 'empty', conversations: 'empty', suggestions: 'empty', rhythm: null,
    });
    expect(calendarDayPresentation({ hasFeedback: true, conversationCount: 1, suggestionCount: 2, recurringErrorCount: 0 })).toEqual({
      feedback: 'populated', conversations: 'populated', suggestions: 'populated', rhythm: 'good',
    });
    expect(calendarDayPresentation({ hasFeedback: true, conversationCount: 1, suggestionCount: 0, recurringErrorCount: 2 }).rhythm).toBe('needs-focus');
  });

  it('agrupa o mesmo instante no dia civil real de Kiritimati e Adak', () => {
    const instant = new Date('2026-01-01T10:30:00.000Z');
    const records = {
      dailyFeedbacks: [],
      conversations: [{ id: 'c1', fields: { status: 'completed', started_at: instant.toISOString(), ended_at: instant.toISOString(), duration_seconds: 720, user_id: 'u', language_profile_id: 'p' } }],
      practiceSessions: [{ id: 's1', fields: { type: 'flashcards', status: 'completed', started_at: instant.toISOString(), ended_at: instant.toISOString(), duration_seconds: 600, selected_word_count: 4, correct_count: 3, user_id: 'u', language_profile_id: 'p' } }],
    };
    const kiritimati = buildCalendarMonthSnapshot({ ...records, month: '2026-01', timeZone: 'Pacific/Kiritimati', now: instant });
    const adak = buildCalendarMonthSnapshot({ ...records, month: '2026-01', timeZone: 'America/Adak', now: instant });

    expect(kiritimati.today).toBe('2026-01-02');
    expect(adak.today).toBe('2026-01-01');
    expect(kiritimati.days.find((day) => day.date === '2026-01-02')).toMatchObject({ intensity: 3, flashcardWords: 4 });
    expect(adak.days.find((day) => day.date === '2026-01-01')).toMatchObject({ intensity: 3, flashcardWords: 4 });
    expect(kiritimati.conversationCount).toBe(1);
    expect(adak.conversationCount).toBe(1);
  });
});


it('labels the calendar correction score explicitly', () => {
  const source = readFileSync(new URL('../../mobile/src/features/calendar/CalendarDayScreen.tsx', import.meta.url), 'utf8');
  expect(source).toContain("label={t('ma.progress.corrections')}");
  expect(translateUi('pt-BR', 'ma.progress.corrections')).toBe('Nota de correção');
});
