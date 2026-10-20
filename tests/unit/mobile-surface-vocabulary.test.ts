import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { translateUi } from '@talkito/contracts';
import { resolveRequestTimeoutMs } from '../../mobile/src/api/request-timeout';
import { eligibleSummaryCandidateIds } from '../../mobile/src/features/summary/contract';

const summary = readFileSync(new URL('../../mobile/src/features/summary/SummaryScreen.tsx', import.meta.url), 'utf8');
describe('surface vocabulary mobile handoff', () => {
  it('keeps selection independent for distinct spellings and senses while deduplicating occurrence IDs', () => {
    const groups = [
      { id: 'did', translation: 'fiz', eligible: true, candidateIds: ['m1:did'] },
      { id: 'do', translation: 'fazer', eligible: true, candidateIds: ['m2:do'] },
      { id: 'bank-river', translation: 'margem', eligible: true, candidateIds: ['m3:bank', 'm4:bank'] },
      { id: 'bank-money', translation: 'banco', eligible: true, candidateIds: ['m5:bank'] },
    ];
    expect(eligibleSummaryCandidateIds(groups, ['did', 'bank-river'])).toEqual(['m1:did', 'm3:bank', 'm4:bank']);
  });
  it('opts in both requests and keeps analysis independent from feedback loading', () => {
    expect(summary.match(/vocabularyModel: 'surface-v1'/g)).toHaveLength(2);
    expect(summary).not.toContain('&& summary.isSuccess');
    expect(summary).not.toContain('candidate.forms');
    expect(summary).toContain('candidates.refetch()');
    expect(summary).toContain("t('ml.summary.analyzingMeanings')");
  });
  it.each(['pt-BR', 'en', 'es'] as const)('explains automatic known-meaning reinforcement in %s', locale => {
    const copy = translateUi(locale, 'ml.summary.surfaceDescription');
    expect(copy).not.toBe('ml.summary.surfaceDescription');
    expect(copy).not.toContain('Nothing is saved automatically');
  });
});


it('gives only surface end and flashcard create/retrain explicit bounded AI request budgets', () => {
  const chat = readFileSync(new URL('../../mobile/src/features/chat/ChatScreen.tsx', import.meta.url), 'utf8');
  const flashcards = readFileSync(new URL('../../mobile/src/features/flashcards/FlashcardsScreen.tsx', import.meta.url), 'utf8');
  expect(chat).toMatch(/vocabularyModel: 'surface-v1'[^}]*}\),\s*timeoutMs: 120_000/);
  expect(flashcards.match(/timeoutMs: 120_000/g)).toHaveLength(2);
  expect(flashcards).toMatch(/sourceSessionId: sessionId, mode, vocabularyModel: 'surface-v1' }\), timeoutMs: 120_000/);
  for (const path of ['/api/conversations/c/end', '/api/practice/flashcards', '/api/practice/flashcards/retrain']) {
    expect(resolveRequestTimeoutMs(path, 'POST', 120_000)).toBe(120_000);
  }
  expect(resolveRequestTimeoutMs('/api/conversations/c/end', 'POST')).toBe(60_000);
  expect(resolveRequestTimeoutMs('/api/practice/flashcards', 'POST')).toBe(20_000);
});

it('marks each new mobile conversation entry point without upgrading stored history', () => {
  for (const file of [
    'chat/ConversationStartScreen.tsx',
    'onboarding/OnboardingScreen.tsx',
    'calendar/CalendarDayScreen.tsx',
    'words/NewWordsScreen.tsx',
    'flashcards/FlashcardsScreen.tsx',
  ]) {
    const source = readFileSync(new URL(`../../mobile/src/features/${file}`, import.meta.url), 'utf8');
    expect(source).toContain("vocabularyModel: 'surface-v1'");
  }
  expect(summary).toContain('summaryVocabularyPresentation({ status: candidates.status, data: candidates.data })');
  expect(summary).toContain('t(vocabularyPresentation.description)');
});

it('keeps partial confirmed results usable and offers explicit retry for unresolved meanings', () => {
  expect(summary).toContain('unresolvedCount?: number');
  expect(summary).toContain('Boolean(candidates.data?.unresolvedCount)');
  expect(summary).toContain("t('ml.summary.unresolvedMeanings')");
  expect(summary).toContain('busy={candidates.isFetching}');
  for (const locale of ['pt-BR', 'es', 'en'] as const) {
    expect(translateUi(locale, 'ml.summary.unresolvedMeanings')).not.toBe('ml.summary.unresolvedMeanings');
  }
});


it('requests uncertain analysis again only after the explicit partial-result retry', () => {
  expect(summary).toContain('const retryUnresolvedRef = useRef(false)');
  expect(summary).toContain('const retryUnresolved = retryUnresolvedRef.current;');
  expect(summary).toContain('retryUnresolvedRef.current = false;');
  expect(summary).toContain("vocabularyModel: 'surface-v1', retryUnresolved");
  expect(summary).toContain('retryUnresolvedRef.current = true;');
  expect(summary).toContain('onPress={retryUnresolvedMeanings}');
  expect(summary).toContain('if (candidates.isFetching) return;');
});


it('gates sanitized UI timing measurements to the explicit QA build flag', () => {
  expect(summary).toContain("process.env.EXPO_PUBLIC_QA_METRICS !== '1'");
  for (const stage of ['summary', 'input', 'candidates', 'save']) expect(summary).toContain(`onMetrics: vocabularyTiming('${stage}')`);
  expect(summary).toContain("console.info('[vocabulary-ui-timing]', { stage, totalMs, headersMs, downloadMs, parseMs })");
});
