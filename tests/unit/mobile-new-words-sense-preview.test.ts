import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNewWordsStartRequest, buildNewSensePreview, type NewWordPreview } from '../../mobile/src/features/words/contract';

const legacy: NewWordPreview = { wordId: 'w', senseId: 's', lemma: 'bank', translation: 'margem', partOfSpeech: 'noun' };

describe('mobile sense curriculum preview', () => {
  it('opts new sessions into the curriculum without changing the requested exercise count', () => {
    expect(buildNewWordsStartRequest(5)).toEqual({ count: 5, vocabularyLearningPolicy: 'sense-curriculum-v1' });
    const screen = readFileSync('mobile/src/features/words/NewWordsScreen.tsx', 'utf8');
    expect(screen).toContain('JSON.stringify(buildNewWordsStartRequest(count))');
  });
  it('keeps legacy previews and new words compatible without inventing a contrast', () => {
    expect(buildNewSensePreview(legacy)).toBeNull();
    expect(buildNewSensePreview({ ...legacy, kind: 'new_word', explanation: 'A river edge.' })).toBeNull();
  });
  it('keeps the target explanation distinct from the familiar meaning', () => {
    expect(buildNewSensePreview({ ...legacy, kind: 'new_sense', explanation: '  The land beside a river. ', knownMeaning: ' banco ' })).toEqual({ explanation: 'The land beside a river.', knownMeaning: 'banco' });
    expect(buildNewSensePreview({ ...legacy, kind: 'new_sense', explanation: ' ', knownMeaning: '' })).toBeNull();
    const card = readFileSync('mobile/src/features/words/NativeUnboxingCard.tsx', 'utf8');
    expect(card).toContain("t('ml.new.familiarMeaning'");
    expect(card).toContain('sensePreview.explanation');
  });
});
