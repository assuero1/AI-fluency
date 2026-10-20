type Fragment = { original?: string; corrected?: string; explanation?: string };
const normalize = (text: string) => text.normalize('NFC').replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ').trim().toLocaleLowerCase();


/** A conditional alternative is not evidence that the learner made a gender error. */
function unsupportedConditionalGender(text: string, correction: Fragment): boolean {
  const explanation = normalize(correction.explanation ?? '');
  if (!/\b(?:se|si|if)\b/u.test(explanation) || !/(?:masculin|feminin|femenin|male|female|hombre|mujer)/u.test(explanation)) return false;
  const original = normalize(correction.original ?? '');
  const corrected = normalize(correction.corrected ?? '');
  if (!/^(?:(?:yo|eu)\s+)?(?:estoy|soy|estou|sou)\b/u.test(original)) return false;
  const before = original.match(/[\p{L}\p{M}]+/gu) ?? [];
  const after = corrected.match(/[\p{L}\p{M}]+/gu) ?? [];
  if (before.length !== after.length) return false;
  const changed = before.map((word, index) => ({ word, replacement: after[index] })).filter(row => row.word !== row.replacement);
  if (!changed.length || !changed.every(({ word, replacement }) => word.replace(/[ao](s?)$/u, '$1') === replacement.replace(/[ao](s?)$/u, '$1') && /[ao]s?$/u.test(word) && /[ao]s?$/u.test(replacement))) return false;
  const masculine = changed.every(row => /os?$/u.test(row.replacement));
  const feminine = changed.every(row => /as?$/u.test(row.replacement));
  const message = normalize(text);
  // Require an explicit self-reference, never a name or a third-person mention.
  const subject = masculine ? '(?:un hombre|um homem|masculino)' : feminine ? '(?:una mujer|uma mulher|femenina|feminina)' : '(?!)';
  return !new RegExp('(?:^|[.!?;]\\s*)(?:(?:yo|eu)\\s+)?(?:soy|sou)\\s+' + subject + '\\b', 'u').test(message);
}

/** Reject model corrections from history rather than attaching them to this turn. */
export function currentMessageCorrections<T extends Fragment>(text: string, corrections: T[]): T[] {
  const message = normalize(text);
  const seen = new Set<string>();
  const word = /[\p{L}\p{N}\p{M}_]/u;
  // CJK words use dictionary segmentation instead of whitespace boundaries.
  // A character inside 银行 or 明るい must not match a historical correction.
  const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const segmentedBoundaries = new Set<number>();
  if (unspaced.test(message)) {
    for (const segment of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(message)) {
      segmentedBoundaries.add(segment.index);
      segmentedBoundaries.add(segment.index + segment.segment.length);
    }
  }
  return corrections.filter((correction) => {
    const original = normalize(correction.original ?? '');
    const corrected = normalize(correction.corrected ?? '');
    if (!original || !corrected || unsupportedConditionalGender(text, correction)) return false;
    let offset = message.indexOf(original);
    let belongs = false;
    while (offset >= 0) {
      const before = Array.from(message.slice(0, offset)).at(-1) ?? '';
      const after = Array.from(message.slice(offset + original.length))[0] ?? '';
      const first = Array.from(original)[0];
      const last = Array.from(original).at(-1) ?? '';
      if ((unspaced.test(first) ? segmentedBoundaries.has(offset) : !word.test(first) || !word.test(before))
        && (unspaced.test(last) ? segmentedBoundaries.has(offset + original.length) : !word.test(last) || !word.test(after))) { belongs = true; break; }
      offset = message.indexOf(original, offset + 1);
    }
    const key = JSON.stringify([original, corrected]);
    if (!belongs || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
