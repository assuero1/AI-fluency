import { describe, expect, it } from 'vitest';
import { countLexicalWords, lexicalTokens, targetOccurrenceCount, replaceTargetWithBlank } from '../../lib/learning/sentence-validation';
import { validateGeneratedPhrases } from '../../lib/learning/flashcards';
import type { TeableRecord } from '../../lib/supabase/client';
import type { WordFields } from '../../lib/learning/conversations';
describe('multilingual phrase validation', () => {
  it('accepts a French pronoun plus one new lexical word', () => {
    const words = [{id:'word',fields:{lemma:'boire',display_text:'boire'}}] as TeableRecord<WordFields>[];
    expect(validateGeneratedPhrases([{text:'Je veux boire.',translation:'Eu quero beber.',word_ids:['word']}],words).phrases.has('word')).toBe(true);
  });
  it('recognizes French and Italian elided articles without changing the answer', () => {
    expect(targetOccurrenceCount("L’école est ici.",'école')).toBe(1);
    expect(replaceTargetWithBlank("L’école est ici.",'école')).toBe('L’___ est ici.');
    expect(targetOccurrenceCount("L'acqua è fresca.",'acqua')).toBe(1);
    expect(targetOccurrenceCount('storybook','book')).toBe(0);
    for (const [text, target] of [["L’école est belle.", 'école'], ["L'acqua è fresca.", 'acqua']]) {
      const words = [{id:'word',fields:{lemma:target,display_text:target}}] as TeableRecord<WordFields>[];
      expect(validateGeneratedPhrases([{text,translation:'Exemplo traduzido.',word_ids:['word']}],words).phrases.has('word')).toBe(true);
    }
  });
  it('allows Japanese grammatical pronouns beside one new lexical word', () => {
    const words = [{id:'word',fields:{lemma:'本',display_text:'本'}}] as TeableRecord<WordFields>[];
    expect(validateGeneratedPhrases([{text:'私は本を読む。',translation:'Eu leio um livro.',word_ids:['word']}],words).phrases.has('word')).toBe(true);
    expect(validateGeneratedPhrases([{text:'本は重く古い。',translation:'O livro é pesado e antigo.',word_ids:['word']}],words).phrases.has('word')).toBe(false);
  });
  it('counts Japanese requests and polite verb stems as grammatical units', () => {
    const words = [{id:'word',fields:{lemma:'水',display_text:'水'}}] as TeableRecord<WordFields>[];
    for (const text of ['水をください', '水を飲みます', '水を飲みました', '水を飲みません', '水を飲みませんでした']) expect(validateGeneratedPhrases([{text,translation:'Exemplo traduzido.',word_ids:['word']}],words).phrases.has('word')).toBe(true);
  });
  it('does not join Japanese grammar across whitespace or absorb unrelated words', () => {
    expect(lexicalTokens('くだ さい')).toEqual(['くだ', 'さい']);
    expect(lexicalTokens('水を飲みました')).toEqual(['水', 'を', '飲み', 'ました']);
    expect(lexicalTokens('水を飲みませんでした')).toEqual(['水', 'を', '飲み', 'ませんでした']);
  });
  it('keeps Hindi combining marks inside a lexical word', () => {
    expect(countLexicalWords('मुझे पानी चाहिए।')).toBe(3);
    expect(lexicalTokens('मुझे पानी चाहिए।')).toEqual(['मुझे','पानी','चाहिए']);
  });
});
