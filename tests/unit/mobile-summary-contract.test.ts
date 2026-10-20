import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { translateUi } from '@talkito/contracts';
import {
  summaryCandidateKindLabel,
  buildSummaryPracticeActions,
  conversationDurationMinutes,
  eligibleSummaryCandidateIds,
  formatSummarySaveResult,
  mergeSummarySavedWords,
  summaryCollectionPresentation,
  summaryLearnerName,
  summaryPracticeWordIds,
  summarySavedWordMeta,
} from '../../mobile/src/features/summary/contract';

describe('mobile conversation summary contract', () => {
  it('preserva confirmações enquanto o histórico atualiza, sem duplicar palavras', () => {
    const confirmed = { id: 'saved', translation: 'tradução confirmada' };
    expect(mergeSummarySavedWords([confirmed], [])).toEqual([confirmed]);
    expect(mergeSummarySavedWords([confirmed], [
      { id: 'saved', translation: 'valor antigo' },
      { id: 'previous', translation: 'já salva' },
    ])).toEqual([confirmed, { id: 'previous', translation: 'já salva' }]);
  });
  it('mostra ao menos um minuto de prática', () => {
    expect(conversationDurationMinutes(0)).toBe(1);
    expect(conversationDurationMinutes(91)).toBe(2);
  });

  it('prefere o nome principal e mantém fallback', () => {
    expect(summaryLearnerName({ Name: ' Assuero ', name: 'Outro' })).toBe('Assuero');
    expect(summaryLearnerName({})).toBe('Você');
  });

  it('remove IDs duplicados e inválidos das palavras do resumo', () => {
    expect(summaryPracticeWordIds([{ id: 'w1' }, { id: 'w1' }, { id: ' w2 ' }, { id: '' }])).toEqual(['w1', 'w2']);
  });

  it('cria handoffs limitados às palavras da conversa', () => {
    expect(buildSummaryPracticeActions([{ id: 'w1' }, { id: 'w2' }])).toEqual({
      flashcards: { wordIds: ['w1', 'w2'] },
    });
  });

  it('mantém candidatos inválidos fora do payload mesmo se o estado antigo os selecionar', () => {
    expect(eligibleSummaryCandidateIds([
      { id: 'group-1', eligible: true, translation: 'valid', candidateIds: ['c1', 'c2'] },
      { id: 'group-2', eligible: false, candidateIds: ['c3'] },
      { id: 'group-3', eligible: true, translation: 'valid', candidateIds: ['c2', 'c4'] },
    ], ['group-1', 'group-2', 'group-3'])).toEqual(['c1', 'c2', 'c4']);
  });

  it('preserva o vocabulário do web no resultado de salvamento', () => {
    expect(formatSummarySaveResult({ savedCount: 3, newWordCount: 1, updatedWordCount: 2, rejectedCount: 1 }))
      .toBe('1 nova · 2 atualizadas · 3 usos registrados · 1 uso corrigido ignorado');
    expect(formatSummarySaveResult({ savedCount: 0, rejectedCount: 2 }))
      .toBe('Nenhum uso correto foi salvo; os usos corrigidos foram ignorados.');
  });

  it('distingue resumo sem histórico e histórico preenchido', () => {
    expect(summaryCollectionPresentation({ candidateCount: 0, savedWordCount: 0 })).toEqual({ candidates: 'empty', savedWords: 'empty' });
    expect(summaryCollectionPresentation({ candidateCount: 2, savedWordCount: 1 })).toEqual({ candidates: 'populated', savedWords: 'populated' });
  });

  it('reproduz a semântica usada Nx de W nas palavras salvas', () => {
    const word = { id: 'w1', fields: { translation: '', total_uses: 2 } };
    expect(summarySavedWordMeta(word, [{ wordId: 'w1', translation: 'banco', totalUses: 1 }])).toBe('banco · usada 1x');
    expect(summarySavedWordMeta(word, [])).toBe('usada 2 vez(es)');
  });

  it('keeps W metric assets and renders saved rows without an invented chevron', () => {
    const source = readFileSync(new URL('../../mobile/src/features/summary/SummaryScreen.tsx', import.meta.url), 'utf8');
    for (const icon of ['check-stamp', 'listening-bubble', 'clock-timer', 'book-open']) expect(source).toContain(`icon="${icon}"`);
    const savedSection = source.slice(source.indexOf('Já salvas desta conversa'), source.indexOf('SummaryPracticeActions'));
    expect(savedSection).not.toContain('chevron-right');
  });

  it('keeps the W progress focus heading, metric icons and strength tones', () => {
    const source = readFileSync(new URL('../../mobile/src/features/progress/ProgressScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain('ma.progress.weekFocus');
    expect(source).toMatch(/Metric icon="check-stamp"[\s\S]*tone="primary"/);
    expect(source).toMatch(/Metric icon="check-stamp"[\s\S]*tone="warning"/);
    expect(source).toMatch(/Metric icon="growth-stairs"[\s\S]*tone="info"/);
    expect(source).toContain('toneBubble(item.tone)');
  });
});


it('labels the summary correction metric as a score rather than an applied count', () => {
  const source = readFileSync(new URL('../../mobile/src/features/summary/SummaryScreen.tsx', import.meta.url), 'utf8');
  expect(source).toContain("label={t('ml.summary.correctionScore')}");
  expect(source).not.toContain('ml.summary.correctionsApplied');
  expect(translateUi('pt-BR', 'ml.summary.correctionScore')).toBe('Nota de correção');
  expect(translateUi('en-US', 'ml.summary.correctionScore')).toBe('Correction score');
  expect(translateUi('es-ES', 'ml.summary.correctionScore')).toBe('Puntuación de corrección');
});


it('excludes untranslated candidates from empty and select-all payloads', () => {
  const candidates = [
    { id: 'blank', eligible: true, translation: '  ', candidateIds: ['blank-use'] },
    { id: 'valid', eligible: true, translation: 'telescópio', candidateIds: ['valid-use'] },
  ];
  expect(eligibleSummaryCandidateIds(candidates, [])).toEqual([]);
  expect(eligibleSummaryCandidateIds(candidates, ['blank', 'valid'])).toEqual(['valid-use']);
});

it.each(['pt-BR', 'es', 'en'] as const)('distinguishes new word from a new vocabulary use in %s', (locale) => {
  expect(summaryCandidateKindLabel('new_word', locale)).toBe(translateUi(locale, 'ml.summary.newWord'));
  expect(summaryCandidateKindLabel('new_sense_of_existing', locale)).toBe(translateUi(locale, 'ml.summary.newUse'));
  expect(summaryCandidateKindLabel('new_word', locale)).not.toBe(summaryCandidateKindLabel('new_sense_of_existing', locale));
});
