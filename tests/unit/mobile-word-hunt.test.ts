import { describe, expect, it } from 'vitest';
import { detectHuntWords, parseHuntWords } from '../../mobile/src/features/chat/contract';

describe('mobile word hunt', () => {
  const words = [
    { wordId: 'w1', lemma: 'figure out', translation: 'descobrir', forms: ['figuring out'] },
    { wordId: 'w2', lemma: 'run', translation: 'correr', forms: ['running'] },
  ];

  it('lê a missão persistida e reconhece lema ou forma sem falsos positivos', () => {
    expect(parseHuntWords(JSON.stringify(words))).toEqual(words);
    expect(detectHuntWords('I am figuring out the answer.', words).map((word) => word.wordId)).toEqual(['w1']);
    expect(detectHuntWords('The runway is ready.', words)).toEqual([]);
  });

  it('ignora dados persistidos inválidos', () => {
    expect(parseHuntWords('{invalid')).toEqual([]);
    expect(parseHuntWords(null)).toEqual([]);
  });
});
