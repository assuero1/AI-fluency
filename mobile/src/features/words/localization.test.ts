import { describe, expect, it } from 'vitest';
import { translateUi } from '@talkito/contracts';
import { messages as pt } from '../../../../packages/contracts/src/i18n/mobile-learning-pt-BR';
import { messages as es } from '../../../../packages/contracts/src/i18n/mobile-learning-es';
import { messages as en } from '../../../../packages/contracts/src/i18n/mobile-learning-en';

function placeholders(value: string) {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe('mobile learning UI catalogs', () => {
  it('keeps the same keys, plural forms and placeholders in all three languages', () => {
    const referenceKeys = Object.keys(pt).sort();
    expect(referenceKeys.length).toBeGreaterThan(200);
    expect(Object.keys(es).sort()).toEqual(referenceKeys);
    expect(Object.keys(en).sort()).toEqual(referenceKeys);
    for (const key of referenceKeys) {
      const variants = [pt, es, en].map((catalog) => catalog[key as keyof typeof catalog]);
      const reference = variants[0];
      for (const variant of variants) {
        expect(typeof variant).toBe(typeof reference);
        const forms = typeof variant === 'string' ? [variant] : Object.values(variant);
        const referenceForms = typeof reference === 'string' ? [reference] : Object.values(reference);
        for (const form of forms) expect(placeholders(form)).toEqual(placeholders(referenceForms[0]));
      }
    }
  });

  it('renders plural, accessibility and session labels with the selected UI locale', () => {
    expect(translateUi('pt-BR', 'ml.words.saved', { count: 1 })).toBe('1 palavra salva');
    expect(translateUi('es-ES', 'ml.words.saved', { count: 2 })).toBe('2 palabras guardadas');
    expect(translateUi('en-US', 'ml.words.listenWord', { word: 'bank' })).toBe('Hear bank pronounced');
    expect(translateUi('en-US', 'practice.originalLanguage', { language: 'Portuguese (Brazil)' })).toContain('Portuguese (Brazil)');
  });
});
