import { describe, expect, it } from 'vitest';
import { summaryVocabularyPresentation } from '../../mobile/src/features/summary/contract';

describe('summary vocabulary policy presentation', () => {
  it.each(['pending', 'error', 'success'] as const)('makes no saved-meaning claim without confirmed data (%s)', status => {
    expect(summaryVocabularyPresentation({ status })).toEqual({ mode: 'pending', heading: 'ml.summary.wordsUsed', description: null, history: 'hidden' });
  });
  it('shows known hybrid words as practiced and hides their meaning claims', () => {
    expect(summaryVocabularyPresentation({ status: 'success', data: { vocabularyPolicy: 'word-count-new-only-v1' } })).toEqual({ mode: 'hybrid', heading: 'ml.summary.hybridHeading', description: 'ml.summary.hybridDescription', history: 'practiced' });
  });
  it('preserves confirmed legacy and surface descriptions', () => {
    expect(summaryVocabularyPresentation({ status: 'success', data: {} })).toMatchObject({ mode: 'legacy', heading: 'ml.summary.saveNewWords', description: 'ml.summary.saveDescription', history: 'saved' });
    expect(summaryVocabularyPresentation({ status: 'success', data: { vocabularyModel: 'surface-v1' } }).description).toBe('ml.summary.surfaceDescription');
  });
  it('keeps confirmed policy visible during refetch or a background error', () => {
    const data = { vocabularyPolicy: 'word-count-new-only-v1' };
    expect(summaryVocabularyPresentation({ status: 'error', data })).toEqual(summaryVocabularyPresentation({ status: 'success', data }));
  });
});
