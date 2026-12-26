import { normalizeVocabularySpelling } from '@talkito/contracts';
import type { NativeLanguageCode } from '@talkito/contracts';
// lib/learning/new-words-validation.ts
import { normalizeVocabularyToken, parseVocabularyForms } from "./vocabulary-selection";
import { NEW_WORDS_SENTENCE_MAX_WORDS, NEW_WORDS_SENTENCE_MIN_WORDS, SENTENCES_PER_WORD } from "./new-words-contracts";
import { allowedFunctionWords, countLexicalWords, lexicalTokens, targetOccurrenceCount } from "./sentence-validation";
import type { AnswerMatch } from "./flashcard-contracts";
import { compareFlashcardAnswer } from "./flashcard-answer";
import type { JudgedTranslation, TranslationVerdict } from "./new-words-contracts";

export type ProposedWord = { lemma: string; translation: string; partOfSpeech: string };
export type ExistingBankWord = { lemma: string; displayText: string; formsJson?: string };

/**
 * Filtra a proposta da IA: sem palavras do banco (lemma/display/formas),
 * sem function words (stopwords), sem duplicatas e sempre com tradução.
 * `count` limita o tamanho da sessão (3/5/8).
 */
export function validateProposedWords(items: unknown, existingWords: ExistingBankWord[], count: number, options: { exactSpelling?: boolean } = {}): ProposedWord[] {
  const normalize = options.exactSpelling ? normalizeVocabularySpelling : normalizeVocabularyToken;
  if (!Array.isArray(items) || count < 1) return [];
  const taken = new Set(existingWords.flatMap((word) => [
    normalize(word.lemma || word.displayText),
    normalize(word.displayText),
    ...parseVocabularyForms(word.formsJson).map(normalize)
  ].filter(Boolean)));
  const result: ProposedWord[] = [];
  for (const item of items) {
    if (result.length >= count) break;
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const lemma = typeof record.lemma === "string" ? record.lemma.trim() : "";
    const translation = typeof record.translation === "string" ? record.translation.trim() : "";
    if (!lemma || !translation) continue;
    const normalized = normalize(lemma);
    if (!normalized || taken.has(normalized) || allowedFunctionWords.has(normalized)) continue;
    taken.add(normalized);
    result.push({
      lemma,
      translation: translation.slice(0, 200),
      partOfSpeech: typeof record.part_of_speech === "string" ? record.part_of_speech.trim().slice(0, 60) : ""
    });
  }
  return result;
}

export type GeneratedSentence = { text: string; translation: string; supportWords?: Array<{ text: string; translation: string }> };
export type BundledNewWord = ProposedWord & { sentences: GeneratedSentence[] };

function sentenceContainsTargetRelaxed(sentence: string, lemma: string): boolean {
  if (targetOccurrenceCount(sentence, lemma) >= 1) return true;
  const normSentence = normalizeVocabularyTokenSafe(sentence);
  const normLemma = normalizeVocabularyTokenSafe(lemma);
  if (!normLemma) return false;
  if (normSentence.includes(normLemma)) return true;
  // Permite flexão simples de verbos/substantivos (ex.: prefixo de 4+ letras)
  if (normLemma.length >= 4) {
    const stem = normLemma.slice(0, Math.max(4, normLemma.length - 2));
    return lexicalTokens(sentence).some((token) => token.startsWith(stem));
  }
  return false;
}

/**
 * Valida o pacote único de palavras + frases retornado em 1 chamada de IA.
 * Descarta duplicatas do banco, palavras sem tradução e palavras sem frases válidas.
 */
export function validateNewWordsBundle(
  items: unknown,
  existingWords: ExistingBankWord[],
  count: number
): { words: BundledNewWord[]; rejectionReasons: Record<string, number> } {
  const rejectionReasons: Record<string, number> = {};
  const reject = (reason: string) => { rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1; };
  if (!Array.isArray(items) || count < 1) return { words: [], rejectionReasons };

  const proposed = validateProposedWords(items, existingWords, count * 2);
  const byNormLemma = new Map(proposed.map((word) => [normalizeVocabularyTokenSafe(word.lemma), word]));
  const result: BundledNewWord[] = [];
  const usedLemmas = new Set<string>();

  for (const item of items) {
    if (result.length >= count) break;
    if (!item || typeof item !== "object") { reject("invalid_shape"); continue; }
    const record = item as Record<string, unknown>;
    const rawLemma = typeof record.lemma === "string" ? record.lemma.trim() : "";
    const normLemma = normalizeVocabularyTokenSafe(rawLemma);
    const word = byNormLemma.get(normLemma);
    if (!word || usedLemmas.has(normLemma)) continue;

    const rawSentences = Array.isArray(record.sentences) ? record.sentences : [];
    const seen = new Set<string>();
    const sentences: GeneratedSentence[] = [];
    for (const raw of rawSentences) {
      if (sentences.length >= SENTENCES_PER_WORD) break;
      if (!raw || typeof raw !== "object") { reject("invalid_sentence"); continue; }
      const entry = raw as Record<string, unknown>;
      const text = typeof entry.text === "string" ? entry.text.trim() : "";
      const translation = typeof entry.translation === "string" ? entry.translation.trim() : "";
      if (!text || !translation) { reject("empty_sentence"); continue; }
      const lexicalCount = countLexicalWords(text);
      if (lexicalCount < NEW_WORDS_SENTENCE_MIN_WORDS || lexicalCount > NEW_WORDS_SENTENCE_MAX_WORDS + 2) { reject("sentence_length"); continue; }
      if (/```|https?:\/\/|\b(?:json|translation)\b/iu.test(text)) { reject("technical_tokens"); continue; }
      if (!sentenceContainsTargetRelaxed(text, word.lemma)) { reject("target_missing"); continue; }
      const key = text.toLocaleLowerCase();
      if (seen.has(key)) { reject("duplicate"); continue; }
      seen.add(key);

      const rawSupport = Array.isArray(entry.supportWords) ? entry.supportWords : [];
      const supportWords = rawSupport
        .filter((hint): hint is { text: string; translation: string } =>
          Boolean(hint && typeof hint === "object" && typeof (hint as Record<string, unknown>).text === "string" && typeof (hint as Record<string, unknown>).translation === "string"
            && ((hint as Record<string, unknown>).text as string).trim().length > 0
            && ((hint as Record<string, unknown>).translation as string).trim().length > 0))
        .map((hint) => ({ text: hint.text.trim().slice(0, 80), translation: hint.translation.trim().slice(0, 160) }))
        .slice(0, 6);

      sentences.push({ text, translation, ...(supportWords.length ? { supportWords } : {}) });
    }
    if (sentences.length === 0) { reject("no_valid_sentences"); continue; }
    usedLemmas.add(normLemma);
    result.push({ ...word, sentences });
  }

  return { words: result, rejectionReasons };
}

/**
 * Valida as frases geradas pela IA contra o repertório do aluno: tamanho
 * 2–6 palavras lexicais, alvo presente exatamente 1×, no máximo 1 token
 * lexical fora do vocabulário conhecido + function words (escapatória para
 * flexões), sem duplicatas, no máximo SENTENCES_PER_WORD por palavra.
 */
export function validateGeneratedSentences(
  items: unknown,
  newWords: Array<{ id: string; lemma: string }>,
  knownWords: string[],
  options: { requireSupport?: boolean } = {}
) {
  const sentencesByWord = new Map<string, GeneratedSentence[]>();
  const droppedWordIds: string[] = [];
  const rejectionReasons: Record<string, number> = {};
  const reject = (reason: string) => { rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1; };
  if (!Array.isArray(items)) return { sentencesByWord, droppedWordIds, rejectionReasons };

  const knownTokens = new Set(knownWords.flatMap((word) => lexicalTokens(word)));
  const targetByLemma = new Map(newWords.map((word) => [normalizeVocabularyTokenSafe(word.lemma), word]));
  const seenSentences = new Set<string>();
  const perWordCount = new Map<string, number>();

  for (const item of items) {
    if (!item || typeof item !== "object") { reject("invalid_shape"); continue; }
    const record = item as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    const translation = typeof record.translation === "string" ? record.translation.trim() : "";
    const lemma = typeof record.word === "string" ? normalizeVocabularyTokenSafe(record.word) : "";
    const target = targetByLemma.get(lemma);
    if (!text || !translation || !target) { reject("invalid_shape"); continue; }
    const lexicalCount = countLexicalWords(text);
    if (lexicalCount < NEW_WORDS_SENTENCE_MIN_WORDS || lexicalCount > NEW_WORDS_SENTENCE_MAX_WORDS) { reject("too_many_words"); continue; }
    if (/```|https?:\/\/|\b(?:json|translation)\b/iu.test(text)) { reject("technical_tokens"); continue; }
    if (targetOccurrenceCount(text, target.lemma) !== 1) { reject("target_occurrences"); continue; }
    const targetTokens = new Set(lexicalTokens(target.lemma));
    const unknown = lexicalTokens(text).filter((token) =>
      !knownTokens.has(token) && !targetTokens.has(token) && !allowedFunctionWords.has(token)
    );
    if (new Set(unknown).size > 1) { reject("unknown_words"); continue; }
    // Até artigos/pronomes precisam de ajuda quando ainda não foram aprendidos.
    const supportTokens = [...new Set(lexicalTokens(text).filter((token) =>
      !knownTokens.has(token) && !targetTokens.has(token)
    ))];
    const supplied = Array.isArray(record.supportWords) ? record.supportWords : [];
    const supportWords = supportTokens.flatMap((token) => {
      const hint = supplied.find((item) => item && typeof item === "object"
        && typeof item.text === "string" && lexicalTokens(item.text).length === 1
        && lexicalTokens(item.text)[0] === token
        && typeof item.translation === "string" && item.translation.trim()
        && item.translation.length <= 160);
      return hint ? [{ text: token, translation: hint.translation.trim() as string }] : [];
    });
    if (options.requireSupport && supportWords.length !== supportTokens.length) {
      reject("missing_support"); continue;
    }
    const normalizedSentence = text.toLocaleLowerCase();
    if (seenSentences.has(normalizedSentence)) { reject("duplicate"); continue; }
    if ((perWordCount.get(target.id) ?? 0) >= SENTENCES_PER_WORD) { reject("too_many_per_word"); continue; }
    seenSentences.add(normalizedSentence);
    perWordCount.set(target.id, (perWordCount.get(target.id) ?? 0) + 1);
    sentencesByWord.set(target.id, [...(sentencesByWord.get(target.id) ?? []), {
      text, translation, ...(options.requireSupport || supportWords.length ? { supportWords } : {})
    }]);
  }
  for (const word of newWords) {
    if (!sentencesByWord.get(word.id)?.length) droppedWordIds.push(word.id);
  }
  return { sentencesByWord, droppedWordIds, rejectionReasons };
}

function normalizeVocabularyTokenSafe(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

const translationVerdicts: TranslationVerdict[] = ["correct", "acceptable", "minor_error", "incorrect"];

export function mapVerdictToMatch(verdict: TranslationVerdict): AnswerMatch {
  if (verdict === "correct") return "exact";
  return verdict;
}

export function sanitizeJudgment(value: unknown, referenceTranslation: string, nativeLanguageCode: NativeLanguageCode = 'pt-BR', userTranslation?: string): JudgedTranslation | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const verdict = translationVerdicts.find((candidate) => candidate === record.verdict);
  if (!verdict) return null;
  const rawFeedback = typeof record.feedback === "string" ? record.feedback.trim() : "";
  // Judgment feedback advances to the next sentence; this is not a request-error retry.
  const retryInstruction = /(^|[.!?]\s+)(?:tente\s+(?:novamente|de\s+novo|outra\s+vez)|try\s+(?:again|once\s+more)|int[eé]ntalo\s+(?:de\s+nuevo|otra\s+vez)|vuelve\s+a\s+intentarlo)(?=[.!?]|$)/giu;
  const quotedSpans = [...rawFeedback.matchAll(/"[^"]*"|“[^”]*”|'[^']*'|‘[^’]*’/gu)]
    .map(match => ({ start: match.index!, end: match.index! + match[0].length }));
  const advancingFeedback = rawFeedback.replace(retryInstruction, (instruction, boundary: string, offset: number) => {
    const commandStart = offset + boundary.length;
    if (quotedSpans.some(span => commandStart >= span.start && commandStart < span.end)) return instruction;
    return boundary + {
    'pt-BR': 'Confira a tradução corrigida',
    es: 'Revisa la traducción corregida',
    en: 'Check the corrected translation',
  }[nativeLanguageCode];
  });
  const corrected = typeof record.corrected_translation === "string" && record.corrected_translation.trim()
    ? record.corrected_translation.trim()
    : referenceTranslation;
  const newSense = typeof record.new_sense_translation === "string" && record.new_sense_translation.trim()
    ? record.new_sense_translation.trim().slice(0, 200)
    : undefined;
  // Only describe an observable edit; this does not validate meaning or change the verdict.
  // Keep case, spacing and punctuation so mixed edits retain the teacher's explanation.
  const original = userTranslation?.normalize("NFC");
  const correction = corrected.normalize("NFC");
  const stripMarks = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");
  const diacriticsOnly = verdict === "minor_error" && original !== undefined && original !== correction
    && stripMarks(original) === stripMarks(correction);
  const diacriticsFeedback = {
    'pt-BR': 'Confira os sinais diacríticos na tradução corrigida.',
    es: 'Revisa los signos diacríticos en la traducción corregida.',
    en: 'Check the diacritics in the corrected translation.',
  };
  return {
    verdict,
    feedback: (diacriticsOnly ? diacriticsFeedback[nativeLanguageCode] : advancingFeedback || feedbackFallback(verdict, nativeLanguageCode)).slice(0, 300),
    correctedTranslation: corrected,
    // Sentido novo só faz sentido quando o aluno acertou.
    ...(verdict === "correct" || verdict === "acceptable" ? { newSenseTranslation: newSense } : {})
  };
}

export function feedbackFallback(verdict: TranslationVerdict, code: NativeLanguageCode) {
  const messages = {
    'pt-BR': { incorrect: 'Ainda não é essa a tradução. Veja a tradução esperada e vamos para a próxima.', minor_error: 'Quase isso! Confira os detalhes na tradução esperada.', correct: 'Isso mesmo!' },
    es: { incorrect: 'Todavía no es la traducción. Revisa la traducción esperada y continúa.', minor_error: '¡Casi! Revisa los detalles en la traducción esperada.', correct: '¡Así es!' },
    en: { incorrect: 'That is not the translation yet. Check the expected translation and continue.', minor_error: 'Almost! Check the details in the expected translation.', correct: 'That’s right!' },
  };
  return messages[code][verdict === 'acceptable' ? 'correct' : verdict];
}

export function fallbackJudgment(userTranslation: string, referenceTranslation: string, nativeLanguageCode: NativeLanguageCode = 'pt-BR'): JudgedTranslation {
  const match = compareFlashcardAnswer(userTranslation, referenceTranslation);
  const verdict: TranslationVerdict = match === "exact" || match === "acceptable" ? "correct"
    : match === "minor_error" ? "minor_error"
    : "incorrect";
  return { verdict, feedback: feedbackFallback(verdict, nativeLanguageCode), correctedTranslation: referenceTranslation };
}
