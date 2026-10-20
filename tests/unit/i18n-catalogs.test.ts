import { afterEach, describe, expect, it } from 'vitest';
import { translateUi, uiCatalogs, validateUiCatalogs } from '@talkito/contracts';

const originalPluralRules = Object.getOwnPropertyDescriptor(Intl, 'PluralRules')!;
describe('UI catalogs', () => {
  afterEach(() => Object.defineProperty(Intl, 'PluralRules', originalPluralRules));
  it('renders the home header and counts when Android Hermes lacks PluralRules', () => {
    Object.defineProperty(Intl, 'PluralRules', { configurable: true, value: undefined });
    expect(translateUi('pt-BR', 'practice.streakLabel', { count: 0 })).toBeTruthy();
    expect(translateUi('pt-BR', 'words.count', { count: 1 })).toBe('1 palavra');
    expect(translateUi('es-ES', 'words.count', { count: 1 })).toBe('1 palabra');
    expect(translateUi('en-US', 'words.count', { count: 1 })).toBe('1 word');
    expect(translateUi('pt-BR', 'words.count', { count: 2 })).toBe('2 palavras');
    expect(translateUi('es-ES', 'words.count', { count: 2 })).toBe('2 palabras');
    expect(translateUi('en-US', 'words.count', { count: 2 })).toBe('2 words');
    expect(translateUi('pt-BR', 'words.count', { count: 0 })).toBe('0 palavra');
    expect(translateUi('en-US', 'words.count', { count: 0 })).toBe('0 words');
  });
  it('keeps keys and placeholders identical across all languages', () => {
    expect(validateUiCatalogs(uiCatalogs)).toEqual([]);
    expect(validateUiCatalogs({ ...uiCatalogs, en: { ...uiCatalogs.en, 'practice.answerLanguage': 'Answer' } })).toContain('en:practice.answerLanguage:placeholders');
  });
  it('interpolates literally without recursively interpreting user text', () => {
    expect(translateUi('en-US', 'practice.answerLanguage', { language: '<b>{count}$&</b>' })).toBe('Answer in <b>{count}$&</b>');
  });
  it('pluralizes whole messages with locale numbers', () => {
    expect(translateUi('es-ES', 'words.count', { count: 1 })).toBe('1 palabra');
    expect(translateUi('en-US', 'words.count', { count: 2 })).toBe('2 words');
    expect(translateUi('pt-BR', 'words.count', { count: 1000 })).toBe('1.000 palavras');
    expect(translateUi('en-US', 'words.count', { count: 0 })).toBe('0 words');
  });
  it('requires a plural count even when the visible text only names the words', () => {
    expect(translateUi('es-ES', 'wu.chat.hunted', { count: 1, words: 'agua' })).toBe('¡Palabra encontrada: agua!');
    expect(translateUi('en-US', 'wu.chat.hunted', { count: 2, words: 'water, bread' })).toBe('Words found: water, bread!');
    // @ts-expect-error Plural messages require count even without a count placeholder.
    expect(() => translateUi('en-US', 'wu.chat.hunted', { words: 'water' })).toThrow('Missing UI parameter: count');
  });
  it('fails for missing keys and parameters during development/tests', () => {
    // @ts-expect-error Unknown keys must fail at compile time as well.
    expect(() => translateUi('en-US', 'unknown')).toThrow('Missing UI message');
    // @ts-expect-error Required placeholders cannot be omitted.
    expect(() => translateUi('es-ES', 'practice.answerLanguage')).toThrow('Missing UI parameter');
  });
  it('includes accessible selection and recovery messages', () => {
    expect(translateUi('en-US', 'onboarding.nativeLanguage')).toBe('Your native language');
    expect(translateUi('es-ES', 'common.retry')).toBe('Volver a intentar');
  });
});
