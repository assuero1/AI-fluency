import type { NativeLanguageCode } from './languages';

export type VocabularyChatMessage = { id: string; fields: { role: string; text: string; channel?: string } };
export type VocabularyChatCorrection = { fields: { message_id: string; original_text: string; corrected_text: string } };
export type VocabularyDictionaryEntry = { id?: string; lemma: string; displayText: string; formsJson?: string };
export type ConversationVocabularyInput = { language: string; nativeLanguageCode: NativeLanguageCode; messages: VocabularyChatMessage[]; corrections: VocabularyChatCorrection[]; words: VocabularyDictionaryEntry[] };

export type VocabularyCandidate = {
  id: string;
  text: string;
  normalized: string;
  source: "user" | "assistant";
  messageId: string;
  context: string;
  occurrenceCount: number;
  correctOccurrenceCount: number;
  incorrectOccurrenceCount: number;
  eligible: boolean;
};

type VocabularyOccurrence = Omit<VocabularyCandidate, "id" | "occurrenceCount" | "correctOccurrenceCount" | "incorrectOccurrenceCount" | "eligible"> & {
  wasCorrect: boolean;
  occurrenceOrdinal: number;
  tokenStart?: number;
};

export function normalizeVocabularySpelling(value: string) {
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .normalize("NFC");
}

function vocabularyCandidateId(source: VocabularyCandidate["source"], normalized: string) {
  return `${source}:${normalized}`;
}

const CJK_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function tokenize(value: string) {
  if (CJK_REGEX.test(value) && typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("ja-JP", { granularity: "word" });
    return [...segmenter.segment(value)]
      .filter((item) => item.isWordLike)
      .map((item) => normalizeVocabularySpelling(item.segment))
      .filter(Boolean);
  }
  return [...value.matchAll(/[\p{L}À-ÿ]+(?:['’][\p{L}À-ÿ]+)*/gu)]
    .map((match) => normalizeVocabularySpelling(match[0]))
    .filter(Boolean);
}

export function findChangedOriginalTokens(originalText: string, correctedText: string) {
  const original = tokenize(originalText);
  const corrected = tokenize(correctedText);
  const lengths = Array.from({ length: original.length + 1 }, () => Array<number>(corrected.length + 1).fill(0));
  for (let left = original.length - 1; left >= 0; left -= 1) {
    for (let right = corrected.length - 1; right >= 0; right -= 1) {
      lengths[left][right] = original[left] === corrected[right]
        ? lengths[left + 1][right + 1] + 1
        : Math.max(lengths[left + 1][right], lengths[left][right + 1]);
    }
  }
  const changed: string[] = [];
  let left = 0;
  let right = 0;
  while (left < original.length) {
    if (right < corrected.length && original[left] === corrected[right]) {
      left += 1;
      right += 1;
    } else if (right < corrected.length && lengths[left][right + 1] > lengths[left + 1][right]) {
      right += 1;
    } else {
      changed.push(original[left]);
      left += 1;
    }
  }
  return changed;
}

export function extractVocabularyOccurrences(
  messages: VocabularyChatMessage[],
  corrections: VocabularyChatCorrection[] = [],
  language = "",
  _nativeLanguageCode?: NativeLanguageCode,
  selectedSpellings?: ReadonlySet<string>
) {
  void _nativeLanguageCode; // Retained for callers; native-language words are no longer discarded.
  const incorrectByMessage = new Map<string, Map<string, number>>();
  for (const correction of corrections) {
    const counts = incorrectByMessage.get(correction.fields.message_id) ?? new Map<string, number>();
    for (const token of findChangedOriginalTokens(correction.fields.original_text, correction.fields.corrected_text)) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    incorrectByMessage.set(correction.fields.message_id, counts);
  }
  const occurrences: VocabularyOccurrence[] = [];
  for (const message of messages) {
    if (message.fields.role !== "user" && message.fields.role !== "assistant") continue;
    const ordinalByToken = new Map<string, number>();
    const tokens = /^(ja|zh)$/i.test(language) && typeof Intl.Segmenter === "function"
      ? [...new Intl.Segmenter(language === "zh" ? "zh-CN" : "ja-JP", { granularity: "word" }).segment(message.fields.text)].filter(item => item.isWordLike).map(item => ({ text: item.segment, start: item.index }))
      : [...message.fields.text.matchAll(/\p{L}[\p{L}\p{M}]*(?:['’][\p{L}\p{M}]+)*/gu)].map(match => ({ text: match[0], start: match.index! }));
    for (const { text, start } of tokens) {
      const normalized = normalizeVocabularySpelling(text);
      if (!normalized || (selectedSpellings && !selectedSpellings.has(normalized))) continue;
      const occurrenceOrdinal = (ordinalByToken.get(normalized) ?? 0) + 1;
      ordinalByToken.set(normalized, occurrenceOrdinal);
      const incorrectCounts = incorrectByMessage.get(message.id);
      const incorrectRemaining = incorrectCounts?.get(normalized) ?? 0;
      const wasCorrect = message.fields.role !== "user" || incorrectRemaining === 0;
      if (!wasCorrect) {
        incorrectCounts?.set(normalized, incorrectRemaining - 1);
        // Erroneous spellings are never offered as dictionary entries. Their
        // corrected replacements are added below without credit for mastery.
        continue;
      }
      occurrences.push({
        text,
        normalized,
        source: message.fields.role,
        messageId: message.id,
        context: message.fields.text,
        wasCorrect,
        occurrenceOrdinal,
        tokenStart: start
      });
    }
    if (message.fields.role === "user") {
      const seenCorrections = new Set<string>();
      for (const correction of corrections) {
        if (correction.fields.message_id !== message.id) continue;
        const { original_text: original, corrected_text: corrected } = correction.fields;
        const key = JSON.stringify([original, corrected]);
        if (seenCorrections.has(key)) continue;
        seenCorrections.add(key);
        // Reverse the same alignment to obtain replacements/insertions, not
        // unchanged words in the correction's sentence.
        for (const text of findChangedOriginalTokens(corrected, original)) {
          const normalized = normalizeVocabularySpelling(text);
          if (selectedSpellings && !selectedSpellings.has(normalized)) continue;
          const occurrenceOrdinal = (ordinalByToken.get(normalized) ?? 0) + 1;
          ordinalByToken.set(normalized, occurrenceOrdinal);
          occurrences.push({ text, normalized, source: "user", messageId: message.id,
            context: corrected, wasCorrect: false, occurrenceOrdinal });
        }
      }
    }
  }
  return occurrences;
}

export function extractVocabularyCandidates(
  messages: VocabularyChatMessage[],
  corrections: VocabularyChatCorrection[] = [],
  language = "",
  nativeLanguageCode?: NativeLanguageCode
) {
  const candidates = new Map<string, VocabularyCandidate>();
  for (const occurrence of extractVocabularyOccurrences(messages, corrections, language, nativeLanguageCode)) {
    const id = vocabularyCandidateId(occurrence.source, occurrence.normalized);
    const existing = candidates.get(id);
    if (existing) {
      existing.occurrenceCount += 1;
      if (occurrence.wasCorrect) existing.correctOccurrenceCount += 1;
      else existing.incorrectOccurrenceCount += 1;
      existing.eligible = true;
      continue;
    }
    candidates.set(id, {
      id,
      text: occurrence.text,
      normalized: occurrence.normalized,
      source: occurrence.source,
      messageId: occurrence.messageId,
      context: occurrence.context,
      occurrenceCount: 1,
      correctOccurrenceCount: occurrence.wasCorrect ? 1 : 0,
      incorrectOccurrenceCount: occurrence.wasCorrect ? 0 : 1,
      eligible: true
    });
  }
  return [...candidates.values()];
}

/**
 * Apenas palavras produzidas pelo usuário entram no pipeline de análise e
 * salvamento: sugestões que só apareceram em mensagens da IA não medem
 * domínio do aluno e inflam a análise (mais chunks de LLM, mais gravações).
 */
export function extractUserVocabularyCandidates(
  messages: VocabularyChatMessage[],
  corrections: VocabularyChatCorrection[] = [],
  language = "",
  nativeLanguageCode?: NativeLanguageCode
) {
  return extractVocabularyCandidates(messages, corrections, language, nativeLanguageCode).filter((candidate) => candidate.source === "user");
}

/** Stable identity independent of AI lemma/sense choices. */
export function vocabularyOccurrenceId(occurrence: Pick<VocabularyOccurrence, "messageId" | "source" | "normalized" | "occurrenceOrdinal">) {
  return `occ:${JSON.stringify([occurrence.messageId, occurrence.source, occurrence.normalized, occurrence.occurrenceOrdinal])}`;
}

/** One target per analysis item; repeated spellings may have different meanings. */
export function extractContextualVocabularyCandidates(
  messages: VocabularyChatMessage[], corrections: VocabularyChatCorrection[] = [],
  language = "", nativeLanguageCode?: NativeLanguageCode
): VocabularyCandidate[] {
  return extractVocabularyOccurrences(messages, corrections, language, nativeLanguageCode).map(occurrence => {
    const start = occurrence.tokenStart ?? occurrence.context.toLocaleLowerCase().indexOf(occurrence.text.toLocaleLowerCase());
    const context = start >= 0
      ? `${occurrence.context.slice(0, start)}<target>${occurrence.context.slice(start, start + occurrence.text.length)}</target>${occurrence.context.slice(start + occurrence.text.length)}`
      : occurrence.context;
    return { id: vocabularyOccurrenceId(occurrence), text: occurrence.text, normalized: occurrence.normalized,
      source: occurrence.source, messageId: occurrence.messageId, context, occurrenceCount: 1,
      correctOccurrenceCount: occurrence.wasCorrect ? 1 : 0,
      incorrectOccurrenceCount: occurrence.wasCorrect ? 0 : 1, eligible: true };
  });
}

export function parseVocabularyForms(value: string | undefined) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((form): form is string => typeof form === "string" && Boolean(form.trim())) : [];
  } catch {
    return [];
  }
}

const IRREGULAR_LEMMAS = normalizeIrregularLemmas({
  en: { went: "go", gone: "go", was: "be", were: "be", been: "be", did: "do", done: "do", had: "have", made: "make" },
  pt: {
    fui: "ir", foi: "ir", fomos: "ir", foram: "ir", vou: "ir", vai: "ir", vamos: "ir", vão: "ir",
    sou: "ser", somos: "ser", são: "ser", era: "ser", eram: "ser",
    tive: "ter", teve: "ter", tivemos: "ter", tiveram: "ter"
  },
  es: { fui: "ir", fue: "ir", fuimos: "ir", fueron: "ir", voy: "ir", va: "ir", vamos: "ir", van: "ir" },
  fr: { étais: "être", était: "être", étions: "être", étaient: "être" },
  it: { sono: "essere", era: "essere", erano: "essere", siamo: "essere" }
});

// Preserve dictionary spelling in fallback lemmas, including accents.
function normalizeIrregularLemmas(value: Record<string, Record<string, string>>) {
  return Object.fromEntries(
    Object.entries(value).map(([code, forms]) => [
      code,
      Object.fromEntries(Object.entries(forms).map(([form, lemma]) => [normalizeVocabularySpelling(form), normalizeVocabularySpelling(lemma)]))
    ])
  );
}

export function fallbackVocabularyLemma(value: string, language: string) {
  const word = normalizeVocabularySpelling(value);
  const code = language.toLowerCase().split(/[-_]/)[0];
  if (IRREGULAR_LEMMAS[code]?.[word]) return IRREGULAR_LEMMAS[code][word];
  if (code === "en") {
    if (word.length > 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
    if (word.length > 5 && word.endsWith("ing")) return undoubleFinalConsonant(word.slice(0, -3));
    if (word.length > 4 && word.endsWith("ed")) return undoubleFinalConsonant(word.slice(0, -2));
    if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
    if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  }
  if (code === "es") {
    if (word.endsWith("ando") && word.length > 5) return `${word.slice(0, -4)}ar`;
    if (word.endsWith("iendo") && word.length > 6) return `${word.slice(0, -5)}er`;
  }
  if (code === "fr" && word.endsWith("ant") && word.length > 4) return `${word.slice(0, -3)}er`;
  if (code === "it" && word.endsWith("ando") && word.length > 5) return `${word.slice(0, -4)}are`;
  if (code === "it" && word.endsWith("endo") && word.length > 5) return `${word.slice(0, -4)}ere`;
  return word;
}

function undoubleFinalConsonant(value: string) {
  const last = value.at(-1);
  const previous = value.at(-2);
  return last && last === previous && !/[aeiou]/.test(last) ? value.slice(0, -1) : value;
}

// Validate forward from a known lemma; stripping arbitrary suffixes can credit typos.
export function isVocabularyInflectionOf(surface: string, lemma: string, language: string) {
  const word = normalizeVocabularySpelling(surface);
  const base = normalizeVocabularySpelling(lemma);
  const code = language.toLowerCase().split(/[-_]/)[0];
  if (!word || !base) return false;
  if (word === base || IRREGULAR_LEMMAS[code]?.[word] === base) return true;
  if (code === "en") {
    const consonantY = /[^aeiou]y$/.test(base);
    const plural = consonantY ? `${base.slice(0, -1)}ies` : /(?:s|x|z|ch|sh|o)$/.test(base) ? `${base}es` : `${base}s`;
    const past = consonantY ? `${base.slice(0, -1)}ied` : base.endsWith("e") ? `${base}d` : `${base}ed`;
    const progressive = base.endsWith("ie") ? `${base.slice(0, -2)}ying` : /[^e]e$/.test(base) && !/(?:ye|oe)$/.test(base) ? `${base.slice(0, -1)}ing` : `${base}ing`;
    return word === plural || word === past || word === progressive;
  }
  if (code === "es" && base.endsWith("ar")) return word === `${base.slice(0, -2)}ando`;
  if (code === "es" && base.endsWith("er")) return word === `${base.slice(0, -2)}iendo`;
  if (code === "fr" && base.endsWith("er")) return word === `${base.slice(0, -2)}ant`;
  if (code === "it" && base.endsWith("are")) return word === `${base.slice(0, -3)}ando`;
  if (code === "it" && base.endsWith("ere")) return word === `${base.slice(0, -3)}endo`;
  return false;
}

// Index once, then compare each unique spelling. Preserve diacritics and counts.
export function partitionVocabularyCandidates(candidates: VocabularyCandidate[], words: VocabularyDictionaryEntry[], language: string) {
  const keys = new Set(words.flatMap(word => [word.lemma, word.displayText, ...parseVocabularyForms(word.formsJson)]).map(normalizeVocabularySpelling).filter(Boolean));
  const known: VocabularyCandidate[] = [];
  const fresh: VocabularyCandidate[] = [];
  for (const candidate of candidates) {
    (keys.has(candidate.normalized) || words.some((word) => isVocabularyInflectionOf(candidate.normalized, word.lemma, language)) ? known : fresh).push(candidate);
  }
  return { known, fresh };
}

export function partitionConversationVocabulary(messages: VocabularyChatMessage[], corrections: VocabularyChatCorrection[], words: VocabularyDictionaryEntry[], language: string, nativeLanguageCode?: NativeLanguageCode) {
  return partitionVocabularyCandidates(extractUserVocabularyCandidates(messages, corrections, language, nativeLanguageCode), words, language);
}
