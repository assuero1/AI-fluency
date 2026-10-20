/** Match words while preserving the original text and whitespace exactly. */
export function correctionOriginalSegments(original: string, corrected: string) {
  const source = original.match(/\s+|[^\s]+/gu) ?? [];
  const words = source.filter((token) => !/^\s+$/u.test(token));
  const target = corrected.match(/[^\s]+/gu) ?? [];
  // Long feedback remains readable without quadratic work on the chat thread.
  if (words.length > 160 || target.length > 160) return [{ text: original, changed: false }];
  const lengths = Array.from({ length: words.length + 1 }, () => new Uint16Array(target.length + 1));
  for (let i = words.length - 1; i >= 0; i -= 1) {
    for (let j = target.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = words[i] === target[j] ? 1 + lengths[i + 1][j + 1] : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const unchanged = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < words.length && j < target.length) {
    if (words[i] === target[j]) { unchanged.add(i); i += 1; j += 1; }
    else if (lengths[i + 1][j] >= lengths[i][j + 1]) i += 1;
    else j += 1;
  }
  let wordIndex = 0;
  return source.map((text) => ({ text, changed: /^\s+$/u.test(text) ? false : !unchanged.has(wordIndex++) }));
}
