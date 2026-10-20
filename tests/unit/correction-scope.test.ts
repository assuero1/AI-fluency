import { describe, expect, it } from 'vitest';
import { currentMessageCorrections } from '../../lib/learning/correction-scope';

describe('current message corrections', () => {
  const old = { original: 'No tengo muy amigos', corrected: 'No tengo muchos amigos' };
  it('rejects both historical errors from the actual conversation', () => {
    const current = { original: 'necesito Un amigo también', corrected: 'necesito un amigo también' };
    expect(currentMessageCorrections('Si, hace falta! necesito Un amigo también. A veces necesito hablar con alguien pero no hay nadie', [old, { original: 'A menudo a estoy sola', corrected: 'A menudo estoy sola' }, current])).toEqual([current]);
  });
  it('allows the same error again when it really occurs in the new message', () => {
    expect(currentMessageCorrections('No tengo muy amigos otra vez.', [old])).toEqual([old]);
  });
  it('tolerates whitespace, case, apostrophe and Unicode composition', () => {
    const c = { original: "L'amour es cafe\u0301", corrected: "L'amour es café." };
    expect(currentMessageCorrections('L’AMOUR  es\ncafé', [c])).toEqual([c]);
  });
  it('rejects matches inside other words', () => {
    expect(currentMessageCorrections('the café', [{ original: 'he', corrected: 'him' }, { original: 'caf', corrected: 'café' }])).toEqual([]);
  });
  it('finds a later complete occurrence', () => {
    const c = { original: 'he', corrected: 'him' };
    expect(currentMessageCorrections('the he!', [c])).toEqual([c]);
  });
  it('deduplicates within this turn only', () => {
    expect(currentMessageCorrections(old.original, [old, { ...old }])).toEqual([old]);
  });
  it('preserves punctuation corrections and accent differences', () => {
    const c = { original: 'Hola,,', corrected: 'Hola,' };
    expect(currentMessageCorrections('Hola,, amigo!', [c])).toEqual([c]);
    expect(currentMessageCorrections('sí', [{ original: 'si', corrected: 'sí' }])).toEqual([]);
  });
  it.each([
    ['昨日、学校に行きます。', '行きます', '行きました'],
    ['我昨天去学校。', '去', '去了'],
  ])('keeps corrections within unspaced text: %s', (message, original, corrected) => {
    const correction = { original, corrected };
    expect(currentMessageCorrections(message, [correction])).toEqual([correction]);
  });
  it('still rejects historical corrections in unspaced text', () => {
    expect(currentMessageCorrections('今日は家にいます。', [{ original: '学校に行きます', corrected: '学校に行きました' }])).toEqual([]);
  });
  it('does not relax Latin word boundaries next to unspaced scripts', () => {
    expect(currentMessageCorrections('私はthebookを読みます。', [{ original: 'book', corrected: 'books' }])).toEqual([]);
  });
  it.each([
    ['明るい部屋が好きです。', '明', '暗'],
    ['银行附近有很多商店。', '行', '去'],
  ])('rejects a historical CJK fragment embedded in a different word: %s', (message, original, corrected) => {
    expect(currentMessageCorrections(message, [{ original, corrected }])).toEqual([]);
  });
});

describe('conditional gender corrections', () => {
  const correction = { original: 'Estoy tranquila', corrected: 'Estoy tranquilo', explanation: 'Concordância de gênero: se o falante é masculino, o adjetivo deve ser "tranquilo". Se for feminina, "tranquila" está correto.' };
  it('does not penalize a valid first-person adjective on an unsupported gender assumption', () => {
    expect(currentMessageCorrections('Estoy tranquila. Tengo una lista de tareas. Hay frutas en casa.', [correction])).toEqual([]);
  });
  it('preserves an explicit masculine self-reference supporting the same correction', () => {
    expect(currentMessageCorrections('Soy un hombre. Estoy tranquila.', [correction])).toEqual([correction]);
  });
  it('does not mistake third-person masculine words for evidence about the speaker', () => {
    expect(currentMessageCorrections('Mi padre es un hombre tranquilo. Estoy tranquila.', [correction])).toEqual([]);
  });
  it('does not turn a negated identity into gender evidence', () => {
    expect(currentMessageCorrections('No soy un hombre. Estoy tranquila.', [correction])).toEqual([]);
  });
  it('keeps actual agreement errors with an explicit referent', () => {
    const actual = { original: 'El chico está tranquila', corrected: 'El chico está tranquilo', explanation: 'El adjetivo debe concordar con el chico.' };
    expect(currentMessageCorrections(actual.original, [actual])).toEqual([actual]);
  });
  it('keeps ordinary first-person grammar corrections', () => {
    const actual = { original: 'Estoy muy amigos', corrected: 'Tengo muchos amigos', explanation: 'Use tener para expresar posesión.' };
    expect(currentMessageCorrections(actual.original, [actual])).toEqual([actual]);
  });
});
