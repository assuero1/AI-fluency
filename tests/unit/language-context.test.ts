import { describe, expect, it } from 'vitest';
import { normalizeNativeLanguage, isNativeLanguageCode, interfaceLocaleFor, speechLocaleFor, answerLanguageFor } from '@talkito/contracts';

describe('language contracts', () => {
  it('normalizes read aliases while validating persisted writes strictly', () => {
    for (const [input, output] of [['pt', 'pt-BR'], ['pt_BR', 'pt-BR'], ['es-MX', 'es'], ['en-GB', 'en'], ['fr', 'pt-BR']] as const) {
      expect(normalizeNativeLanguage(input)).toBe(output);
    }
    expect(normalizeNativeLanguage(null)).toBe('pt-BR');
    for (const input of ['pt', 'pt_BR', 'es-MX', 'en-GB', 'fr', null, {}, 1]) expect(isNativeLanguageCode(input)).toBe(false);
    for (const input of ['pt-BR', 'es', 'en']) expect(isNativeLanguageCode(input)).toBe(true);
  });
  it('maps presentation and speech locales independently of timezone', () => {
    expect(interfaceLocaleFor('es')).toBe('es-ES');
    expect(interfaceLocaleFor('en')).toBe('en-US');
    expect(interfaceLocaleFor('pt-BR')).toBe('pt-BR');
    const codes = ['pt-BR', 'es', 'en', 'fr', 'it', 'ja', 'zh', 'hi'] as const;
    expect(codes.map(speechLocaleFor)).toEqual(['pt-BR', 'es-ES', 'en-US', 'fr-FR', 'it-IT', 'ja-JP', 'zh-CN', 'hi-IN']);
  });
  it('uses the session snapshot for each answer direction', () => {
    const snapshot = { nativeLanguageCode: 'es', targetLanguageCode: 'ja', contentContractVersion: 2 } as const;
    expect(answerLanguageFor('target_to_native', snapshot)).toBe('es');
    expect(answerLanguageFor('listening', snapshot)).toBe('es');
    expect(answerLanguageFor('native_to_target', snapshot)).toBe('ja');
    expect(answerLanguageFor('cloze', snapshot)).toBe('ja');
  });
});
