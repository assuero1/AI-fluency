import { describe, expect, it } from 'vitest';
import { buildChatVocabularyPlan } from '../../packages/contracts/src/chat-vocabulary-plan';
import { summaryVocabularyRequest } from '../../mobile/src/features/summary/contract';

const registered = ['tranquila', 'solamente', 'lista', 'tareas', 'debe', 'hay', 'frutas'];
const messages = [{ id: 'fixture-spanish', fields: { role: 'user', text: 'TRANQUILA solamente lista tareas debe hay frutas tranquila frutas' } }];

describe('round09 Spanish vocabulary identity', () => {
  it('preserves occurrence identity while inventory membership changes', () => {
    const initial = buildChatVocabularyPlan({ messages, language: 'es', knownSpellings: [], inventoryVersion: 'before' });
    const refreshed = buildChatVocabularyPlan({ messages, language: 'es', knownSpellings: registered, inventoryVersion: 'after' });
    expect(initial.unknown).toHaveLength(7);
    expect(refreshed.unknown).toEqual([]);
    expect(refreshed.known.map(group => group.occurrences.map(row => row.id))).toEqual(initial.unknown.map(group => group.occurrences.map(row => row.id)));
    expect(refreshed.known.reduce((total, group) => total + group.observedCount, 0)).toBe(9);
  });

  it('keeps inflections and diacritics independent of registered lemmas and display aliases', () => {
    const plan = buildChatVocabularyPlan({ messages: [{ id: 'forms', fields: { role: 'user', text: 'tranquila tranquilo frutas fruta debe deber tareas tarea sí si' } }], language: 'es', knownSpellings: [...registered, 'sí'], inventoryVersion: 'exact' });
    expect(plan.unknown.map(group => group.normalized)).toEqual(['tranquilo', 'fruta', 'deber', 'tarea', 'si']);
  });

  it('keeps legacy discovery semantics explicit for the same synthetic Spanish input', () => {
    const input = { messages, corrections: [], language: 'es', nativeLanguageCode: 'pt-BR' as const, words: registered.map(lemma => ({ lemma, displayText: lemma })) };
    expect(summaryVocabularyRequest(input)).toMatchObject({ includeNewSenses: true });
    expect(summaryVocabularyRequest(input).newCandidateIds).toHaveLength(9);
    expect(summaryVocabularyRequest({ ...input, vocabularyPolicy: 'word-count-new-only-v1' })).toMatchObject({ includeNewSenses: false, newCandidateIds: [], knownCount: 7 });
  });
});
