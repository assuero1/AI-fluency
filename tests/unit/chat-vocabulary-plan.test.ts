import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildChatVocabularyPlan } from '../../packages/contracts/src/chat-vocabulary-plan';

const message = (id: string, text: string, role = 'user') => ({ id, fields: { role, text } });
const input = { language: 'pt', inventoryVersion: 'v1', knownSpellings: ['fazer', 'avó'] };
afterEach(() => vi.restoreAllMocks());

describe('buildChatVocabularyPlan', () => {
  it('groups repeated exact spellings, preserving accents, forms and distinct contexts', () => {
    const plan = buildChatVocabularyPlan({ ...input, messages: [message('a', 'Fazer fiz avó avo AVÓ'), message('b', 'fiz'), message('c', 'assistantonly', 'assistant')] });
    expect(plan.known.map(group => group.normalized)).toEqual(['fazer', 'avó']);
    expect(plan.unknown.map(group => group.normalized)).toEqual(['fiz', 'avo']);
    const group = plan.unknown[0];
    expect(group.observedCount).toBe(2);
    expect(group.eligibleCount).toBe(2);
    expect(group.occurrences.map(occurrence => occurrence.messageId)).toEqual(['a', 'b']);
    expect(new Set(group.occurrences.map(occurrence => occurrence.id)).size).toBe(2);
    expect(plan.inventoryVersion).toBe('v1');
  });

  it('normalizes decomposed Unicode and compatibility forms without mutating inputs', () => {
    const messages = [message('a', 'AVO\u0301 Ｆａｚｅｒ')];
    const snapshot = JSON.stringify(messages);
    const plan = buildChatVocabularyPlan({ ...input, messages });
    expect(plan.known.map(group => group.normalized)).toEqual(['avó', 'fazer']);
    expect(JSON.stringify(messages)).toBe(snapshot);
    expect(buildChatVocabularyPlan({ ...input, messages })).toEqual(plan);
  });

  it('retains observed mistakes but never credits the generated correction as a spontaneous use', () => {
    const plan = buildChatVocabularyPlan({ ...input, language: 'en', messages: [message('a', 'I goed go')], corrections: [{ fields: { message_id: 'a', original_text: 'I goed go', corrected_text: 'I went go' } }] });
    const mistake = plan.unknown.find(group => group.normalized === 'goed')!;
    expect(mistake).toMatchObject({ observedCount: 1, eligibleCount: 0, incorrectCount: 1 });
    expect(mistake.occurrences[0].eligible).toBe(false);
    expect(plan.unknown.some(group => group.normalized === 'went')).toBe(false);
    expect(plan.unknown.find(group => group.normalized === 'go')?.eligibleCount).toBe(1);
  });

  it('preserves apostrophes and separate occurrence identities in one message', () => {
    const plan = buildChatVocabularyPlan({ ...input, language: 'en', messages: [message('a', "don't don't l’été")] });
    expect(plan.unknown.map(group => group.normalized)).toEqual(["don't", 'l’été']);
    expect(new Set(plan.unknown[0].occurrences.map(occurrence => occurrence.id)).size).toBe(2);
  });

  it.each([['zh-CN', '我喜欢猫', '猫'], ['ja-JP', '猫が好きです', '猫']])('segments %s using its language', (language, text, token) => {
    const plan = buildChatVocabularyPlan({ ...input, language, messages: [message('a', text)] });
    expect(plan.segmentation).toBe('intl');
    expect(plan.unknown.map(group => group.normalized)).toContain(token);
  });

  it('fails closed for CJK without Segmenter while keeping Latin regex available', () => {
    vi.spyOn(Intl, 'Segmenter').mockImplementation(undefined as never);
    Object.defineProperty(Intl, 'Segmenter', { configurable: true, value: undefined });
    const plan = buildChatVocabularyPlan({ ...input, language: 'zh', messages: [message('a', '我喜欢猫')] });
    expect(plan.segmentation).toBe('unsupported');
    expect(plan.unknown).toEqual([]);
    expect(buildChatVocabularyPlan({ ...input, messages: [message('a', 'fiz')] }).segmentation).toBe('regex');
  });
});
