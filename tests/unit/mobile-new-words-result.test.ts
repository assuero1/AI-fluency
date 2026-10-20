import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { translateUi } from '@talkito/contracts';

describe('new words result accuracy', () => {
  it('keeps the session score and presents word completion without inventing mastery', () => {
    const source = readFileSync(new URL('../../mobile/src/features/words/NewWordsResult.tsx', import.meta.url), 'utf8');
    expect(source).toContain('score={result.score}');
    expect(source).toContain("t('ml.new.wordPracticeCompleted')");
    expect(source).toContain('name="check"');
    expect(source).not.toContain('100%');
    expect(source).not.toContain('wordEnergy');
  });
  it.each([
    ['pt-BR', 'palavra nova', 'palavras novas', 'Testar 1 palavra em uma conversa', 'Prática concluída'],
    ['en-US', 'new word', 'new words', 'Try 1 word in a conversation', 'Practice completed'],
    ['es-ES', 'palabra nueva', 'palabras nuevas', 'Probar 1 palabra en una conversación', 'Práctica completada'],
  ] as const)('uses completion and singular/plural labels in %s', (locale, one, many, action, done) => {
    expect(translateUi(locale, 'ml.new.newWordsMetric', { count: 1 })).toBe(one);
    expect(translateUi(locale, 'ml.new.newWordsMetric', { count: 2 })).toBe(many);
    expect(translateUi(locale, 'ml.new.testConversation', { count: 1 })).toBe(action);
    expect(translateUi(locale, 'ml.new.wordPracticeCompleted')).toBe(done);
  });
});
