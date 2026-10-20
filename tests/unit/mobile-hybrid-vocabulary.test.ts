import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { summaryVocabularyRequest } from '../../mobile/src/features/summary/contract';

const input = {
  language: 'en', nativeLanguageCode: 'pt-BR' as const,
  messages: [{ id: 'm1', fields: { role: 'user', text: 'book book apple' } }],
  corrections: [], words: [{ lemma: 'book', displayText: 'Book' }],
};

describe('mobile hybrid vocabulary', () => {
  it('sends only unknown observed eligible occurrences and disables new senses', () => {
    const result = summaryVocabularyRequest({ ...input, vocabularyPolicy: 'word-count-new-only-v1' });
    expect(result.includeNewSenses).toBe(false);
    expect(result.newCandidateIds).toHaveLength(1);
    expect(result.knownCount).toBe(1);
    expect(result.unknownCount).toBe(1);
  });
  it('keeps known-only POST viable with zero lexical candidates', () => {
    const result = summaryVocabularyRequest({ ...input, words: [...input.words, { lemma: 'apple', displayText: 'apple' }], vocabularyPolicy: 'word-count-new-only-v1' });
    expect(result.newCandidateIds).toEqual([]);
    expect(result.includeNewSenses).toBe(false);
  });
  it('does not treat a legacy display alias as the same independent spelling', () => {
    const result = summaryVocabularyRequest({ ...input, messages: [{ id: 'm1', fields: { role: 'user', text: 'fiz' } }], words: [{ lemma: 'fazer', displayText: 'fiz' }], vocabularyPolicy: 'word-count-new-only-v1' });
    expect(result.newCandidateIds).toHaveLength(1);
    expect(result.knownCount).toBe(0);
  });
  it('preserves legacy candidate and new-sense behavior without persisted policy', () => {
    const result = summaryVocabularyRequest(input);
    expect(result.includeNewSenses).toBe(true);
    expect(result.newCandidateIds.length).toBeGreaterThan(1);
  });
  it('does not offer chat sense exploration for authoritative new policy', () => {
    const actions = readFileSync('mobile/src/features/chat/MessageActions.tsx', 'utf8');
    expect(actions).toContain("vocabularyPolicy !== 'word-count-new-only-v1'");
    const chat = readFileSync('mobile/src/features/chat/ChatScreen.tsx', 'utf8');
    expect(chat).toContain('vocabularyPolicy={query.data?.vocabularyPolicy}');
  });
});

it('keeps unrelated current senses out of hybrid chat history while preserving legacy glosses', async () => {
  const { summaryHistoryVocabularyRows, mergeSummarySavedWords } = await import('../../mobile/src/features/summary/contract');
  const words = [{ id: 'book', fields: { display_text: 'book', lemma: 'book', translation: 'livro' } }];
  const senses = [{ wordId: 'book', translation: 'livro' }, { wordId: 'book', translation: 'reservar' }];
  const hybrid = summaryHistoryVocabularyRows(words, senses, 'word-count-new-only-v1');
  expect(hybrid).toEqual([{ id: 'book', displayText: 'book', translation: '' }]);
  expect(summaryHistoryVocabularyRows(words, senses)[0].translation).toBe('livro · reservar');
  expect(mergeSummarySavedWords([{ id: 'book', displayText: 'book', translation: 'tradução confirmada' }], hybrid)[0].translation).toBe('tradução confirmada');
});

it('renders existing corrective feedback in the new words exercise result', () => {
  const source = readFileSync('mobile/src/features/words/NewWordsPractice.tsx', 'utf8');
  expect(source).toContain('judgment.feedback.trim()');
  expect(source).toContain('<Text style={styles.feedback}>{judgment.feedback}</Text>');
});

it('separates practiced new meanings from new spellings and unspecified legacy results', async () => {
  const { newWordsResultTargetCounts } = await import('../../mobile/src/features/words/contract');
  expect(newWordsResultTargetCounts([{ kind: 'new_sense' }])).toEqual({ newWords: 0, newSenses: 1, unspecified: 0 });
  expect(newWordsResultTargetCounts([{ kind: 'new_word' }, { kind: 'new_sense' }, {}])).toEqual({ newWords: 1, newSenses: 1, unspecified: 1 });
});
