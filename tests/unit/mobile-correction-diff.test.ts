import { describe, expect, it } from 'vitest';
import { correctionOriginalSegments } from '../../mobile/src/features/chat/correction-diff';

const changed = (original: string, corrected: string) => correctionOriginalSegments(original, corrected).filter((part) => part.changed).map((part) => part.text);

describe('correction original emphasis', () => {
  it('marks only the removed article', () => {
    expect(changed('No me gusta gastar mucho en la comida.', 'No me gusta gastar mucho en comida.')).toEqual(['la']);
  });
  it('preserves matching words between separate edits', () => {
    expect(changed('Yo tener un perro azul', 'Yo tengo un perro negro')).toEqual(['tener', 'azul']);
  });
  it('does not mark original words for an insertion', () => {
    expect(changed('Me gusta comida.', 'Me gusta la comida.')).toEqual([]);
  });
  it('preserves whitespace and Unicode exactly', () => {
    const original = 'Él  está\n aquí.';
    expect(correctionOriginalSegments(original, 'Él está aquí.').map((part) => part.text).join('')).toBe(original);
    expect(changed(original, 'Él está aquí.')).toEqual([]);
  });
  it('handles empty, unchanged and long sentences', () => {
    expect(changed('', 'Hola')).toEqual([]);
    expect(changed('Hola', 'Hola')).toEqual([]);
    expect(changed('Hola', '')).toEqual(['Hola']);
    expect(changed('word '.repeat(161), 'different')).toEqual([]);
  });
});
