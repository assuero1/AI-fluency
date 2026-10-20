import { describe, expect, it } from "vitest";
import { validateGeneratedSentences } from "../../lib/learning/new-words-validation";
import { parseNewWordsSupport } from "../../lib/learning/new-words-contracts";

const targets = [{ id: "water-id", lemma: "water" }];
const sentence = {
  text: "It is water", translation: "É água", word: "water",
  supportWords: [{ text: "it", translation: "isso" }, { text: "is", translation: "é" }]
};
const validate = (known: string[], items: unknown = [sentence]) =>
  validateGeneratedSentences(items, targets, known, { requireSupport: true });

describe("ajuda para palavras de apoio", () => {
  it("explica todos os elementos de apoio para um vocabulário vazio", () => {
    expect(validate([]).sentencesByWord.get("water-id")?.[0].supportWords).toEqual(sentence.supportWords);
  });

  it("reduz as dicas conforme as palavras entram no repertório", () => {
    expect(validate(["it"]).sentencesByWord.get("water-id")?.[0].supportWords).toEqual([sentence.supportWords[1]]);
    expect(validate(["it", "is"]).sentencesByWord.get("water-id")?.[0].supportWords).toEqual([]);
  });

  it("rejeita frases que presumem conhecimento de palavras gramaticais", () => {
    const result = validate([], [{ ...sentence, supportWords: [sentence.supportWords[0]] }]);
    expect(result.droppedWordIds).toEqual(["water-id"]);
    expect(result.rejectionReasons.missing_support).toBe(1);
  });

  it("não aceita uma dica fora da frase como substituta da que falta", () => {
    expect(validate([], [{ ...sentence, supportWords: [{ text: "you", translation: "você" }] }])
      .rejectionReasons.missing_support).toBe(1);
  });

  it("explica também a palavra de conteúdo adicional permitida pelo validador", () => {
    const result = validate([], [{ text: "Cold water", word: "water", translation: "Água fria",
      supportWords: [{ text: "cold", translation: "fria" }, { text: "water", translation: "água" }] }]);
    expect(result.sentencesByWord.get("water-id")?.[0].supportWords).toEqual([{ text: "cold", translation: "fria" }]);
  });

  it("preserva as dicas no formato usado para retomar e tolera cards antigos", () => {
    const hints = validate([]).sentencesByWord.get("water-id")?.[0].supportWords;
    expect(parseNewWordsSupport(JSON.stringify({ supportWords: hints }))).toEqual(hints);
    expect(parseNewWordsSupport("Explicação antiga")).toEqual([]);
    expect(parseNewWordsSupport(undefined)).toEqual([]);
    expect(parseNewWordsSupport('null')).toEqual([]);
    expect(parseNewWordsSupport('{"supportWords":[null,{"text":"is","translation":7}]}')).toEqual([]);
  });
});
