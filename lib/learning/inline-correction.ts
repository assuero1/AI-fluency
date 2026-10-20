// Match explicit language correction instructions, not ordinary conversational advice.
const correctionProse = [
  /\b(?:recuerda|recuerde|ten en cuenta) que\b.{0,80}\b(?:se dice|se escribe|en español)\b/iu,
  /\b(?:se dice|se escribe)\b.{0,100}(?:,\s*no\b|en lugar de\b)/iu,
  /\b(?:deberías|debes|puedes) (?:decir|escribir)\b/iu,
  /\byou (?:should|can) (?:say|write)\s+["“'‘]/iu,
  /\bthe correct (?:form|word|spelling) is\b/iu,
  /\b(?:say|write|use)\s+["“'‘].{0,100}\b(?:instead of|rather than)\b/iu,
  /\b(?:o correto é|a forma correta é)(?=\s)|\bvocê (?:deve|pode) (?:dizer|escrever)\s+["“'‘]/iu,
  /\b(?:on dit|il faut dire|la forme correcte est)\s+["“'‘]/iu,
  /\b(?:si dice|la forma corretta è)\s+["“'‘]/iu,
];

export function containsInlineCorrection(text: string) {
  return correctionProse.some(pattern => pattern.test(text));
}

/** Retain the conversational sentences if a repair fails or still leaks feedback. */
export function withoutInlineCorrection(text: string) {
  return Array.from(new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text), item => item.segment)
    .filter(sentence => !containsInlineCorrection(sentence))
    .join('').trim();
}
