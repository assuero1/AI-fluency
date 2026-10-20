const CJK_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function targetOccurrenceCount(sentence: string, target: string) {
  if (!sentence || !target) return 0;
  if (CJK_REGEX.test(sentence) || CJK_REGEX.test(target)) {
    return [...sentence.matchAll(new RegExp(escapeRegExp(target), "giu"))].length;
  }
  return [...sentence.matchAll(new RegExp(`(^|\\s|[.,;:!?¿¡।॥]|\\b(?:l|d|j|qu|n|s|c|m|t)['’])${escapeRegExp(target)}(?=$|\\s|[.,;:!?¿¡।॥])`, "giu"))].length;
}

export function replaceTargetWithBlank(sentence: string, target: string) {
  if (!sentence || !target) return sentence;
  if (CJK_REGEX.test(sentence) || CJK_REGEX.test(target)) {
    return sentence.replace(new RegExp(escapeRegExp(target), "iu"), "___");
  }
  return sentence.replace(new RegExp(`(^|\\s|[.,;:!?¿¡।॥]|\\b(?:l|d|j|qu|n|s|c|m|t)['’])${escapeRegExp(target)}(?=$|\\s|[.,;:!?¿¡।॥])`, "iu"), (_match, prefix: string) => `${prefix}___`);
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function countLexicalWords(value: string) {
  if (!value) return 0;
  if (CJK_REGEX.test(value) && typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    return lexicalTokens(value).length;
  }
  return value.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu)?.length ?? 0;
}

export function lexicalTokens(value: string) {
  if (!value) return [];
  if (CJK_REGEX.test(value) && typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("ja-JP", { granularity: "word" });
    const segments = [...segmenter.segment(value)].filter((item) => item.isWordLike);
    if (!/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) return segments.map(item => item.segment.normalize("NFC"));
    const grammatical: { segment: string; index: number }[] = [];
    for (let index = 0; index < segments.length; index++) {
      const current = segments[index];
      let grammaticalEnd = index;
      let combined = current.segment;
      // Recompose only adjacent spans known to be grammatical words.
      for (let end = index + 1; end < Math.min(index + 5, segments.length); end++) {
        const next = segments[end];
        if (value.slice(current.index, next.index + next.segment.length) !== combined + next.segment) break;
        combined += next.segment;
        if (allowedFunctionWords.has(combined)) grammaticalEnd = end;
      }
      grammatical.push({ segment: value.slice(current.index, segments[grammaticalEnd].index + segments[grammaticalEnd].segment.length), index: current.index });
      index = grammaticalEnd;
    }
    const tokens: string[] = [];
    for (let index = 0; index < grammatical.length; index++) {
      const current = grammatical[index];
      const suffix = grammatical[index + 1];
      const auxiliary = grammatical[index + 2];
      // ICU splits 飲みます into 飲 + み + ます. Count its lexical stem once.
      if (/\p{Script=Han}$/u.test(current.segment) && suffix && auxiliary
        && /^\p{Script=Hiragana}$/u.test(suffix.segment) && /^(?:ます|ました|ません|ませんでした)$/u.test(auxiliary.segment)
        && current.index + current.segment.length === suffix.index
        && suffix.index + suffix.segment.length === auxiliary.index) {
        tokens.push((current.segment + suffix.segment).normalize("NFC"));
        index += 1;
      } else tokens.push(current.segment.normalize("NFC"));
    }
    return tokens;
  }
  return (value.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu) ?? []).map((token) => token.normalize("NFC").replace(/^(?:l|d|j|qu|n|s|c|m|t)['’](?=\p{L})/u, ""));
}

export const allowedFunctionWords = new Set(
  ("a an the to of in on at for with and or but i you he she it we they my your his her our their am is are was were be been do does did have has had " +
    "o os as um uma uns umas de da do das dos em no na nos nas para por com e ou mas eu você ele ela nós vocês eles elas meu minha seu sua " +
    "el la los las un una unos unas de del al en por para con y o pero yo tú usted él ella nosotros ustedes ellos ellas mi tu su es son era fue ser estar ha han haber " +
    "le les une je tu il elle nous vous ils elles me te se moi toi lui lui-même ne pas est suis sommes êtes sont étais était étions étiez étaient être été ai as avons avez ont avoir eu du des au aux dans sous chez vers entre avant apres pendant depuis dont quand ce cet cette ces mon ton son notre votre leur " +
    "io tu lui lei noi voi loro mi ti si lo li gli sono sei siamo siete è era erano essere ho hai abbiamo avete hanno avere dello della dei degli delle alla ai agli alle dal dalla nel nella tra fra anche se chi cui questo questa questi queste quello quella quelli quelle " +
    "は が を に で と も へ か から まで より ね よ て た だ です ます ました ません ませんでした ください 私 僕 あなた 彼 彼女 私たち あなたたち これ それ あれ この その あの ここ そこ あそこ どこ だれ 誰 何 " +
    "的 了 在 是 我 你 他 她 它 们 不 和 有 也 都 着 会 到 上 下 这 那 吗 呢 吧 " +
    "यह वह ये वे मैं तुम आप हम मुझे तुम्हें हमें क्या जो का की के में पर से को है हैं था थी थे और या नहीं भी तो ही")
    .split(/\s+/)
    .filter(Boolean)
);
