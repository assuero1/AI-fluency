import type { SessionLanguageMetadata } from '@talkito/contracts';
export const newWordsSessionSizes = [1, 3, 5, 8] as const;
export type NewWordsSessionSize = (typeof newWordsSessionSizes)[number];

/** Frases contextuais por palavra nova (enxuto: 3 frases por palavra). */
export const SENTENCES_PER_WORD = 3;
/** Limites de palavras lexicais por frase (2 a 10 palavras para frases naturais). */
export const NEW_WORDS_SENTENCE_MIN_WORDS = 2;
export const NEW_WORDS_SENTENCE_MAX_WORDS = 10;

export type TranslationVerdict = "correct" | "acceptable" | "minor_error" | "incorrect";

export type JudgedTranslation = {
  verdict: TranslationVerdict;
  /** Feedback do professor, na língua nativa do snapshot (1–3 frases). */
  feedback: string;
  /** Tradução de referência (pode ser a do banco ou a correção da IA). */
  correctedTranslation: string;
  /** Tradução do aluno validada como sentido novo; ausente quando não há. */
  newSenseTranslation?: string;
};

export type NewWordPreview = {
  kind?: "new_word" | "new_sense";
  explanation?: string;
  knownMeaning?: string;
  knownMeaningLocale?: import("@talkito/contracts").NativeLanguageCode;
  wordId: string;
  senseId: string;
  lemma: string;
  translation: string;
  partOfSpeech: string;
};

export type NewWordsSentence = {
  id: string;
  sessionId: string;
  targetWordId: string;
  targetSenseId: string;
  /** Frase no idioma alvo (o que o usuário vê e ouve). */
  sentence: string;
  /** Tradução de referência na língua nativa do snapshot. */
  translation: string;
  audioText: string;
  /** Traduções contextuais dos elementos de apoio ainda fora do vocabulário. */
  supportWords?: Array<{ text: string; translation: string }>;
  position: number;
};

export type NewWordsAttemptResult = {
  sentenceId: string;
  clientAttemptId: string;
  judgment: JudgedTranslation;
  rating: "forgot" | "hard" | "good" | "easy";
  senseCreated: boolean;
};

export type NewWordsSessionResult = {
  score: number;
  wordCount: number;
  sentenceCount: number;
  correctSentences: number;
  firstAttemptCorrect: number;
  newSensesAdded: number;
  durationSeconds: number;
  words: NewWordPreview[];
  achievementsUnlocked?: Array<{ key: string; title: string; description: string }>;
};

/** Sessão em preparação: o deck ainda está sendo gerado; o app faz polling do GET. */
export type PreparingNewWordsSession = SessionLanguageMetadata & { preparing: true; sessionId: string; requestedWordCount: number;
  generationStage?: "queued" | "generating" | "persisting" };

/** Falha recente na geração (últimos 10 minutos): a UI mostra erro acionável. */
export type FailedNewWordsSession = SessionLanguageMetadata & { preparing: false; failed: true; sessionId: string; failedReason?: string };

/** Sessão ativa pronta para jogar (mesmo payload de antes, com preparing: false). */
export type ReadyNewWordsSession = SessionLanguageMetadata & {
  preparing: false;
  failed?: false;
  sessionId: string;
  sentences: NewWordsSentence[];
  answeredCount: number;
  answeredSentenceIds: string[];
  nextSentenceId: string;
  languageCode: string;
  languageName: string;
  words: NewWordPreview[];
};

/** Payload de activeSession no GET /api/practice/new-words (null = nada em andamento). */
export type ActiveNewWordsPractice = PreparingNewWordsSession | FailedNewWordsSession | ReadyNewWordsSession;

export function normalizeNewWordsSessionSize(value: unknown): NewWordsSessionSize {
  return (newWordsSessionSizes as readonly unknown[]).includes(value) ? (value as NewWordsSessionSize) : 3;
}

/** Cards anteriores não possuem dicas; usa o campo explanation já existente. */
export function parseNewWordsSupport(value: string | undefined): NonNullable<NewWordsSentence["supportWords"]> {
  try {
    const parsed = JSON.parse(value || "{}");
    if (!Array.isArray(parsed.supportWords)) return [];
    return parsed.supportWords.filter((item: unknown): item is { text: string; translation: string } => {
      if (!item || typeof item !== "object") return false;
      const hint = item as Record<string, unknown>;
      return typeof hint.text === "string" && hint.text.length > 0 && hint.text.length <= 80
        && typeof hint.translation === "string" && hint.translation.length > 0 && hint.translation.length <= 160;
    }).slice(0, NEW_WORDS_SENTENCE_MAX_WORDS);
  } catch { return []; }
}

/** Separa a frase na ocorrência inteira da palavra-alvo (case-insensitive) para destaque na UI. */
export function splitSentenceAroundTarget(sentence: string, lemma: string): { before: string; match: string; after: string } | null {
  const trimmedLemma = lemma.trim();
  if (!trimmedLemma) return null;
  const pattern = new RegExp(`(^|\\s|[.,;:!?¿¡])${trimmedLemma.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|\\s|[.,;:!?¿¡])`, "iu");
  const found = sentence.match(pattern);
  if (!found || found.index === undefined) return null;
  const leading = found[1] ?? "";
  const matchStart = found.index + leading.length;
  const matchEnd = matchStart + found[0].length - leading.length;
  return {
    before: sentence.slice(0, matchStart),
    match: sentence.slice(matchStart, matchEnd),
    after: sentence.slice(matchEnd)
  };
}
