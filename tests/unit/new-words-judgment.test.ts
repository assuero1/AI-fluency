import { describe, expect, it } from "vitest";
import { fallbackJudgment, mapVerdictToMatch, sanitizeJudgment } from "../../lib/learning/new-words-validation";

describe("julgamento de tradução", () => {
  it("mapeia vereditos para match_result", () => {
    expect(mapVerdictToMatch("correct")).toBe("exact");
    expect(mapVerdictToMatch("acceptable")).toBe("acceptable");
    expect(mapVerdictToMatch("minor_error")).toBe("minor_error");
    expect(mapVerdictToMatch("incorrect")).toBe("incorrect");
  });

  it("sanitiza julgamento da IA e limita tamanho do feedback", () => {
    const judgment = sanitizeJudgment(
      { verdict: "acceptable", feedback: "  Também está certo!  ".repeat(20), corrected_translation: "eu como pão", new_sense_translation: "pão francês" },
      "eu como pão"
    );
    expect(judgment?.verdict).toBe("acceptable");
    expect(judgment?.feedback.startsWith("Também")).toBe(true);
    expect(judgment!.feedback.length).toBeLessThanOrEqual(300);
    expect(judgment?.newSenseTranslation).toBe("pão francês");
  });

  it.each([
    ["Nos estudamos na biblioteca.", "Nós estudamos na biblioteca."],
    ["Ela esta aqui.", "Ela está aqui."],
    ["Minha avó chegou.", "Minha avô chegou."],
  ])("descreve somente diacríticos sem reavaliar o veredito: %s", (original, corrected) => {
    const judgment = sanitizeJudgment({ verdict: "minor_error", feedback: "Escreva sem o s.", corrected_translation: corrected }, corrected, "pt-BR", original);
    expect(judgment).toEqual({ verdict: "minor_error", feedback: "Confira os sinais diacríticos na tradução corrigida.", correctedTranslation: corrected });
  });

  it.each([
    ["Nos estudamos.", "Nós estudamos!"],
    ["nos estudamos.", "Nós estudamos."],
    ["Nos  estudamos.", "Nós estudamos."],
    ["Nós estudamos.", "Nós trabalhamos."],
    ["No\u0301s estudamos.", "Nós estudamos."],
  ])("preserva a explicação para alterações mistas ou Unicode equivalente: %s", (original, corrected) => {
    expect(sanitizeJudgment({ verdict: "minor_error", feedback: "Explicação original.", corrected_translation: corrected }, corrected, "pt-BR", original)?.feedback).toBe("Explicação original.");
  });

  it.each(["correct", "acceptable", "incorrect"])("não altera feedback ou veredito %s por semelhança gráfica", (verdict) => {
    expect(sanitizeJudgment({ verdict, feedback: "Explicação original.", corrected_translation: "Nós estudamos." }, "Nós estudamos.", "pt-BR", "Nos estudamos.")).toMatchObject({ verdict, feedback: "Explicação original." });
  });

  it.each([
    ["es", "Revisa los signos diacríticos en la traducción corregida."],
    ["en", "Check the diacritics in the corrected translation."],
  ] as const)("localiza observação de diacríticos em %s", (locale, feedback) => {
    expect(sanitizeJudgment({ verdict: "minor_error", corrected_translation: "café" }, "café", locale, "cafe")?.feedback).toBe(feedback);
  });

  it("descarta julgamento malformado", () => {
    expect(sanitizeJudgment({ verdict: "otimo" }, "x")).toBeNull();
    expect(sanitizeJudgment(null, "x")).toBeNull();
  });

  it("fallback determinístico aceita tradução igual e rejeita diferente", () => {
    expect(fallbackJudgment("Eu como pão.", "eu como pão").verdict).toBe("correct");
    expect(fallbackJudgment("não sei", "eu como pão").verdict).toBe("incorrect");
  });
});

it.each([
  ['pt-BR', 'O sentido mudou. Tente novamente.', 'O sentido mudou. Confira a tradução corrigida.'],
  ['en', 'The meaning changed. Try again.', 'The meaning changed. Check the corrected translation.'],
  ['es', 'El significado cambió. Inténtalo de nuevo.', 'El significado cambió. Revisa la traducción corregida.'],
] as const)('aligns judgment feedback with advancing UI in %s', (locale, feedback, expected) => {
  expect(sanitizeJudgment({ verdict: 'incorrect', feedback }, 'reference', locale)).toMatchObject({ verdict: 'incorrect', feedback: expected });
});

it.each([
  'A tradução de "try again" é "tente novamente".',
  'Se falhar no envio, tente novamente.',
  'Não tente novamente.',
  'Do not try again.',
  'Neste contexto, tente novamente significa repetir a tentativa.',
])('preserves quoted, embedded, conditional and negated explanations: %s', (feedback) => {
  expect(sanitizeJudgment({ verdict: 'incorrect', feedback }, 'reference')?.feedback).toBe(feedback);
});

it.each([
  'A frase é "Pare. Tente novamente."',
  'A frase é “Pare. Tente novamente.”',
  "A frase é 'Pare. Tente novamente.'",
  'A frase é ‘Pare. Tente novamente.’',
])('preserves retry words inside a quoted sentence: %s', (feedback) => {
  expect(sanitizeJudgment({ verdict: 'incorrect', feedback }, 'reference')?.feedback).toBe(feedback);
});
it('replaces a standalone instruction outside a quotation', () => {
  expect(sanitizeJudgment({ verdict: 'incorrect', feedback: 'A frase é "Pare. Tente novamente.". Tente novamente.' }, 'reference')?.feedback)
    .toBe('A frase é "Pare. Tente novamente.". Confira a tradução corrigida.');
});
