import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { messages as pt } from '../../packages/contracts/src/i18n/mobile-account-pt-BR';
import { messages as en } from '../../packages/contracts/src/i18n/mobile-account-en';
import { messages as es } from '../../packages/contracts/src/i18n/mobile-account-es';

describe('AUD-009 and UX-001 calendar/progress presentation', () => {
  it('identifies the correction metric as a score in every locale', () => {
    expect(pt['ma.progress.corrections']).toBe('Nota de correção');
    expect(en['ma.progress.corrections']).toBe('Correction score');
    expect(es['ma.progress.corrections']).toBe('Puntuación de corrección');
  });
  it.each(['app/calendario/[date]/page.tsx', 'mobile/src/features/calendar/CalendarDayScreen.tsx'])('renders completed practice in %s', (path) => {
    const source = readFileSync(path, 'utf8');
    expect(source).toContain('completedPracticeSessions');
    expect(source).toContain("ma.calendar.newWordsPractice");
  });
  it.each(['app/calendario/page.tsx', 'mobile/src/features/calendar/CalendarScreen.tsx'])('marks practice-only days in %s', (path) => {
    expect(readFileSync(path, 'utf8')).toContain('day.hasPractice');
  });
});

// Execute the actual server page with isolated data and presentational components.
it('shows both completed training modalities on a feedback-free day', async () => {
  const component = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const dependencies = {
    React, notFound: () => { throw new Error('unexpected 404'); },
    AppShell: component, BackButton: component, CalendarPracticeButton: component,
    CalendarTopicButton: component, EmptyState: component, IconBubble: component,
    MetricGrid: component, Pill: component, TalkitoIcon: component, TranslationButton: component,
    getServerUi: async () => ({ locale: 'pt-BR', t: (key: string) => (pt as Record<string, unknown>)[key] ?? key }),
    getDailyFeedback: async () => ({ feedback: null, feedbackLanguageHistory: [], recurringErrors: [], suggestedTopics: [], completedConversations: [],
      completedPracticeSessions: [{ id: 'new', type: 'new_words', durationSeconds: 120 }, { id: 'cards', type: 'flashcards', durationSeconds: 60 }] }),
  };
  const source = readFileSync('app/calendario/[date]/page.tsx', 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export default ', '').replace(/export /g, '');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React }, fileName: 'page.tsx' }).outputText;
  const page = new Function(...Object.keys(dependencies), `${js}; return CalendarDetailPage;`)(...Object.values(dependencies));
  const html = renderToStaticMarkup(await page({ params: Promise.resolve({ date: '2026-10-14' }) }));
  expect(html).toContain('Treinos do dia');
  expect(html).toContain('Novas Palavras');
  expect(html).toContain('Revisão de flashcards');
  expect(html).toContain('2 min');
});
