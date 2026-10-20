import { describe, expect, it } from 'vitest';
import { containsInlineCorrection, withoutInlineCorrection } from '../../lib/learning/inline-correction';

describe('inline correction guard', () => {
  it.each([
    'Recuerda que se dice "pensar", no "piensar".',
    'Recuerda que en español se dice "mañana" sin la "n" extra al final.',
    'You should say "I went", instead of "I goes".',
    'O correto é escrever "pensar".',
  ])('detects explicit correction prose: %s', text => expect(containsInlineCorrection(text)).toBe(true));
  it.each([
    'Recuerda que mañana vamos a la biblioteca.',
    'You should read that book. It sounds interesting.',
    'I use a wooden spoon instead of a metal one.',
    'Si dice que quiere leer, puedo recomendarle un libro.',
  ])('keeps ordinary advice and quoted dialogue: %s', text => expect(withoutInlineCorrection(text)).toBe(text));
});
