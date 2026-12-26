import { buildHuntCompletion } from '@talkito/contracts';
import { conversationVocabularyPolicy, WORD_COUNT_NEW_ONLY, HUNT_WORDS_ONLY, type ConversationVocabularyPolicy } from './conversation-vocabulary-policy';
import type { SurfaceVocabularyCacheScope } from "./surface-vocabulary-cache";
import { knownVocabularyCreditConfirmed } from "./known-vocabulary-credit";
import type { VocabularyUsageInput } from "@/lib/supabase/client";
import { analyzeSurfaceVocabulary } from "./surface-vocabulary";
export type VocabularyModelOptions = { vocabularyModel?: "surface-v1"; retryUnresolved?: boolean; surfaceScope?: SurfaceVocabularyCacheScope; compact?: boolean; completionPreview?: unknown; confirmedHuntPolicy?: boolean };
import { createVocabularyTelemetry, currentVocabularyTelemetry, type VocabularyTelemetry } from "./vocabulary-telemetry";
import { parseHuntWords, buildChatVocabularyPlan, extractContextualVocabularyCandidates, vocabularyOccurrenceId, isVocabularyInflectionOf, normalizeVocabularySpelling, extractVocabularyOccurrences, parseVocabularyForms, fallbackVocabularyLemma, partitionVocabularyCandidates, type VocabularyCandidate, type ConversationVocabularyInput } from "@talkito/contracts";
export { normalizeVocabularySpelling, extractVocabularyOccurrences, extractVocabularyCandidates, extractUserVocabularyCandidates, findChangedOriginalTokens, parseVocabularyForms, fallbackVocabularyLemma } from "@talkito/contracts";
export type { VocabularyCandidate } from "@talkito/contracts";
import type { NativeLanguageCode } from "@talkito/contracts";
import { readSessionLanguageSnapshot, pedagogicalLanguageName } from "./language-context";
import { validateSenseMatch } from "./sense-identity-match";
import { verifyVocabularyMeanings } from "./meaning-verification";
import "server-only";

import { createChatCompletion } from "@/lib/ai/client";
import { getTeableClient, TeableRecord, TeableRequestError } from "@/lib/supabase/client";
import { LearningStateError } from "./access";
import { getConversation, WordFields, WordSenseFields, WordUsageSummaryFields } from "./conversations";
import { calculateAdaptiveReview, reviewToWordFields } from "./spaced-repetition";
import {
  aggregateSenseReviewToWordFields,
  canonicalSenseKey,
  canonicalSurfaceSenseKey,
  createWordSense,
  listSensesByWordIds,
  matchesCanonicalSenseKey,
  nextSenseOrderFromList,
  synthesizeLegacySense,
} from "./word-senses";
import type { UserFields } from "./profile";

export type VocabularyCandidateGroups = VocabularyCandidateGroup[] & { unresolvedCount?: number };

export type VocabularyCandidateGroup = {
  id: string;
  lemma: string;
  displayText: string;
  translation: string;
  partOfSpeech: string;
  forms: string[];
  source: "user" | "assistant";
  candidateIds: string[];
  occurrenceCount: number;
  correctOccurrenceCount: number;
  incorrectOccurrenceCount: number;
  eligible: boolean;
  kind: "new_word" | "new_sense_of_existing";
  existingWordId?: string;     // preenchido quando kind === "new_sense_of_existing"
  existingTranslation?: string; // primeiro sentido existente, para o subtítulo do picker
};

export type ExistingVocabularyFamily = {
  id?: string;
  lemma: string;
  displayText: string;
  formsJson?: string;
  translationLocale?: string;
  senseRecords?: Array<{ id: string; translation: string; translationLocale?: string; context?: string }>;
  senses?: string[]; // traduções dos sentidos já cadastrados (primário primeiro)
};

type VocabularyLinguisticData = { lemma: string; translation: string; partOfSpeech: string; isNewSense?: boolean; matchedSenseId?: string };

// Sentidos já cadastrados das palavras conhecidas, enviados à análise para que
// ela distinga "mesmo significado" de "novo significado" no contexto.
type KnownVocabularyEntry = { lemma: string; senses: string[]; senseRecords?: ExistingVocabularyFamily["senseRecords"] };

// Resultado de groupCandidatesByLemma antes da classificação contra o
// vocabulário existente (kind/existingWordId entram só no picker).
type VocabularyCandidateFamily = Omit<VocabularyCandidateGroup, "kind" | "existingWordId" | "existingTranslation">;

const MAX_VOCABULARY_CANDIDATES = 80;
// Fresh occurrences need the same bounded response size as known senses.
// A 20-item response hit the provider deadline before yielding parseable JSON.
const VOCABULARY_ANALYSIS_CHUNK_SIZE = 5;
const KNOWN_VOCABULARY_ANALYSIS_CHUNK_SIZE = 5;
const VOCABULARY_ANALYSIS_CONCURRENCY = 3;
const VOCABULARY_TRANSLATION_FALLBACK_CHUNK_SIZE = 5;
const VOCABULARY_ANALYSIS_CACHE_TTL_MS = 10 * 60_000;
const MAX_VOCABULARY_ANALYSIS_CACHE_ENTRIES = 32;

const vocabularySaveLocks = new Map<string, Promise<Awaited<ReturnType<typeof persistSelectedVocabulary>>>>();

type VocabularyAnalysisCacheEntry = {
  expiresAt: number;
  analyses: Record<string, VocabularyLinguisticData>;
};

// Shares one linguistic analysis between the candidates GET and the save POST so
// the lemma saved is exactly the one the user picked. Entries are keyed by
// conversation id plus a stable hash of the analyzed candidate ids; a changed
// conversation produces new ids and therefore a fresh analysis.
const vocabularyAnalysisCache = new Map<string, VocabularyAnalysisCacheEntry>();

// Compatibility for persisted sense keys and other callers. Dictionary entries
// and correction alignment below use accent-preserving spelling instead.
export function normalizeVocabularyToken(value: string) {
  return normalizeVocabularySpelling(value).normalize("NFD").replace(/[\u0300-\u036f]/gu, "").normalize("NFC");
}

// Common function words per language, stored pre-normalized (lowercase, no
// diacritics). New callers filter the target language only, preserving cognates.
// The legacy overload retains the former Portuguese contamination filter.
const VOCABULARY_STOPWORDS: Record<string, ReadonlySet<string>> = {
  en: new Set([
    "a", "an", "the", "and", "or", "but", "if", "then", "when", "while", "of", "at", "by", "for", "with", "about",
    "between", "into", "through", "during", "before", "after", "to", "from", "in", "out", "on", "off", "over", "under",
    "again", "once", "here", "there", "all", "any", "both", "each", "few", "more", "most", "other", "some", "such",
    "no", "nor", "not", "only", "same", "so", "than", "too", "very", "now", "i", "me", "my", "we", "our", "you",
    "your", "he", "him", "his", "she", "her", "it", "its", "they", "them", "their", "this", "that", "these", "those",
    "am", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did", "would",
    "could", "should", "as", "what", "which", "who", "how", "because", "until", "up", "down"
  ]),
  es: new Set([
    "el", "la", "los", "las", "un", "una", "unos", "unas", "al", "de", "del", "en", "a", "ante", "con", "contra",
    "desde", "entre", "hacia", "hasta", "para", "por", "segun", "sin", "sobre", "tras", "y", "o", "ni", "que",
    "porque", "como", "quando", "donde", "quien", "cual", "cuales", "este", "esta", "esto", "estos", "estas", "ese",
    "esa", "eso", "esos", "esas", "aquel", "aquella", "aquello", "aquellos", "aquellas", "yo", "tu", "ella", "usted",
    "nosotros", "vosotros", "ellos", "ellas", "me", "te", "se", "lo", "le", "nos", "mi", "mis", "su", "sus", "es",
    "son", "soy", "eres", "somos", "sois", "estoy", "estan", "fue", "fui", "ser", "hay", "habia", "he", "has", "han",
    "hemos", "mas", "muy", "ya", "no", "si", "tambien", "tampoco", "pero", "sino", "aunque", "asi", "ahi", "aqui",
    "alla", "ahora", "hoy", "ayer", "siempre", "nunca", "todo", "toda", "todos", "todas", "algo", "nada", "alguien",
    "nadie", "otro", "otra", "otros", "otras", "mismo", "misma", "cada", "tanto", "tanta", "poco", "poca", "mucho", "mucha"
  ]),
  fr: new Set([
    "le", "la", "les", "un", "une", "des", "de", "du", "au", "aux", "en", "dans", "sur", "sous", "chez", "pour",
    "par", "avec", "sans", "vers", "entre", "avant", "apres", "pendant", "depuis", "et", "ou", "mais", "donc", "ni",
    "car", "que", "qui", "quoi", "dont", "quand", "comme", "si", "ce", "cet", "cette", "ces", "mon", "ma", "mes",
    "ton", "ta", "tes", "son", "sa", "ses", "notre", "nos", "votre", "vos", "leur", "leurs", "je", "tu", "il",
    "elle", "on", "nous", "vous", "ils", "elles", "me", "te", "se", "lui", "y", "est", "sont", "suis", "es",
    "sommes", "etes", "etait", "etaient", "etre", "avoir", "ai", "as", "avons", "avez", "ont", "avait", "plus",
    "moins", "tres", "bien", "aussi", "trop", "peu", "beaucoup", "ne", "pas", "jamais", "toujours", "souvent",
    "ici", "maintenant", "meme", "tout", "tous", "toute", "toutes", "autre", "autres", "cela", "ca", "alors",
    "deja", "encore"
  ]),
  it: new Set([
    "il", "lo", "la", "i", "gli", "le", "un", "uno", "una", "di", "del", "dello", "della", "dei", "degli", "delle",
    "a", "al", "alla", "ai", "agli", "alle", "da", "dal", "dalla", "in", "nel", "nella", "con", "su", "sul", "per",
    "tra", "fra", "e", "o", "ma", "anche", "se", "che", "chi", "cui", "quale", "questo", "questa", "questi",
    "queste", "quello", "quella", "quelli", "quelle", "io", "tu", "lui", "lei", "noi", "voi", "loro", "mi", "ti",
    "si", "ci", "vi", "ne", "mio", "mia", "tuo", "tua", "suo", "sua", "nostro", "nostra", "vostro", "vostra",
    "sono", "sei", "siamo", "siete", "era", "erano", "essere", "avere", "ho", "hai", "ha", "abbiamo", "avete",
    "hanno", "aveva", "piu", "meno", "molto", "poco", "troppo", "tanto", "tutto", "tutta", "tutti", "tutte", "non",
    "gia", "ancora", "sempre", "mai", "qui", "qua", "ora", "adesso", "oggi", "ieri", "domani", "come", "quando",
    "dove", "perche", "cosi", "cosa", "stesso", "stessa", "ogni", "qualche"
  ]),
  pt: new Set([
    "o", "a", "os", "as", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das", "em", "no", "na", "nos",
    "nas", "ao", "aos", "por", "pelo", "pela", "pelos", "pelas", "para", "pra", "com", "sem", "sob", "sobre", "entre", "ate", "apos", "antes",
    "depois", "desde", "contra", "e", "ou", "mas", "nem", "que", "porque", "pois", "como", "quando", "onde",
    "quem", "cujo", "cuja", "este", "esta", "isto", "estes", "estas", "esse", "essa", "isso", "esses", "essas",
    "aquele", "aquela", "aquilo", "eu", "tu", "ele", "ela", "eles", "elas", "voce", "voces", "me", "te", "se",
    "lhe", "meu", "minha", "teu", "tua", "seu", "sua", "nosso", "nossa", "ser", "sou", "es", "somos", "sao",
    "era", "eram", "estar", "estou", "estao", "estava", "ter", "tenho", "tem", "temos", "ha", "mais", "menos",
    "muito", "muita", "pouco", "pouca", "tanto", "tanta", "todo", "toda", "todos", "todas", "outro", "outra",
    "mesmo", "mesma", "ja", "ainda", "sempre", "nunca", "nao", "sim", "tambem", "aqui", "ai", "ali", "la",
    "agora", "hoje", "ontem", "amanha", "assim", "entao", "cada", "algum", "alguma", "nenhum", "nenhuma", "algo",
    "nada", "alguem", "ninguem", "tudo", "bem", "num", "numa", "nuns", "numas"
  ]),
  de: new Set([
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer", "einem", "einen", "und", "oder", "aber",
    "denn", "sondern", "wenn", "als", "dass", "weil", "ob", "obwohl", "wie", "wo", "wer", "was", "wen", "wem",
    "welche", "welcher", "welches", "dieser", "diese", "dieses", "ich", "du", "er", "sie", "es", "wir", "ihr",
    "man", "mich", "dich", "sich", "uns", "euch", "mir", "dir", "ihm", "ihnen", "mein", "meine", "dein", "deine",
    "sein", "seine", "unser", "euer", "in", "im", "am", "an", "auf", "aus", "bei", "mit", "nach", "von", "zu",
    "zur", "zum", "durch", "fur", "gegen", "ohne", "um", "uber", "unter", "vor", "hinter", "neben", "zwischen",
    "seit", "bis", "ist", "sind", "bin", "bist", "seid", "war", "waren", "haben", "habe", "hast", "hat", "hatte",
    "werden", "wird", "wurde", "kann", "konnen", "muss", "mussen", "soll", "sollen", "will", "wollen", "darf",
    "mag", "nicht", "kein", "keine", "auch", "noch", "schon", "nur", "sehr", "mehr", "viel", "viele", "wenig",
    "alle", "alles", "jeder", "jede", "manche", "hier", "da", "dort", "jetzt", "heute", "gestern", "morgen",
    "immer", "nie", "oft", "dann", "so", "ja", "nein", "doch"
  ]),
  ja: new Set([
    "の", "に", "は", "を", "た", "が", "で", "て", "と", "し", "れ", "さ", "ある", "いる", "も", "する", "から", "な", "こと", "として",
    "い", "や", "れる", "など", "なっ", "ない", "この", "ため", "その", "あっ", "よう", "また", "もの", "という", "あり", "まで", "られ", "なる",
    "へ", "か", "だ", "これ", "によって", "により", "おり", "より", "による", "ず", "なり", "られる", "において", "ば", "なかっ", "なく",
    "しかし", "について", "せ", "だっ", "その後", "できる", "それ", "う", "ので", "なお", "のみ", "でき", "き", "つ", "における", "および",
    "のも", "どう", "これら", "でした", "ます", "です", "私", "あなた", "彼", "彼女"
  ]),
  zh: new Set([
    "的", "一", "是", "在", "不", "了", "有", "和", "人", "这", "中", "大", "为", "上", "个", "国", "我", "以", "要", "他", "时", "来",
    "用", "们", "生", "到", "作", "地", "于", "出", "就", "分", "对", "成", "会", "可", "主", "发", "年", "动", "同", "工", "也", "能",
    "下", "过", "子", "说", "产", "种", "面", "而", "方", "后", "多", "定", "行", "学", "法", "所", "民", "得", "经", "十", "三", "之",
    "进", "着", "等", "部", "度", "家", "电", "力", "里", "如", "水", "化", "高", "自", "二", "理", "起", "小", "物", "现", "实", "加",
    "量", "都", "两", "体", "制", "机", "当", "使", "点", "从", "业", "本", "去", "把", "那", "你", "她", "很", "吗", "吧", "呢"
  ]),
  hi: new Set([
    "के", "का", "एक", "में", "की", "है", "यह", "और", "से", "हैं", "को", "पर", "इस", "होता", "कि", "जो", "कर", "मे", "गया", "करने",
    "किया", "लिया", "थे", "थी", "था", "मुझे", "हमें", "आप", "तुम", "वह", "वे", "नहीं", "भी", "तो", "ही", "रहा", "रही", "रहे", "हो",
    "सकता", "सकती", "सकते", "हुआ", "हुई", "हुए", "अपना", "अपनी", "अपने", "या", "लेकिन", "क्योंकि", "जब", "तब", "यहाँ", "वहाँ"
  ])
};

const PORTUGUESE_STOPWORDS = VOCABULARY_STOPWORDS.pt;

export function isVocabularyStopword(value: string, language: string, nativeLanguageCode?: NativeLanguageCode) {
  const word = normalizeVocabularyToken(value);
  if (!word) return false;
  if (!nativeLanguageCode && PORTUGUESE_STOPWORDS.has(word)) return true;
  const code = language.toLowerCase().split(/[-_]/)[0];
  return VOCABULARY_STOPWORDS[code]?.has(word) ?? false;
}

export function canonicalVocabularyKey(userId: string, profileId: string, lemma: string) {
  return JSON.stringify([userId, profileId, normalizeVocabularySpelling(lemma)]);
}

/**
 * Keeps the end-of-conversation picker focused on additions.  Comparing the
 * fallback lemma also avoids offering common inflections (for example,
 * "worked") when its base form is already in the learner's vocabulary.
 */
export function filterNewVocabularyCandidates(
  candidates: VocabularyCandidate[],
  existingWords: string[],
  language: string
) {
  const existing = new Set(existingWords.map(normalizeVocabularySpelling));
  return candidates.filter((candidate) =>
    !existing.has(candidate.normalized) &&
    !existing.has(fallbackVocabularyLemma(candidate.normalized, language))
  );
}

export async function groupNewVocabularyCandidates(
  candidates: VocabularyCandidate[],
  existingWords: ExistingVocabularyFamily[],
  language: string,
  conversationId?: string,
  nativeLanguageCode: NativeLanguageCode = "pt-BR",
  includeNewSenses = true,
  options: VocabularyModelOptions = {}
): Promise<VocabularyCandidateGroups> {
  const analysisCandidates = includeNewSenses ? candidates : options.vocabularyModel === "surface-v1"
    ? candidates.filter(candidate => !existingWords.some(word => normalizeVocabularySpelling(word.lemma || word.displayText) === candidate.normalized))
    : partitionVocabularyCandidates(candidates, existingWords, language).fresh;
  const surface = options.vocabularyModel === "surface-v1";
  const ranked = rankVocabularyCandidates(analysisCandidates);
  const limited = surface ? ranked.filter(candidate => candidate.correctOccurrenceCount > 0) : ranked.slice(0, MAX_VOCABULARY_CANDIDATES);
  if (!limited.length) return [];
  const knownVocabulary = existingWords
    .map((word) => ({ lemma: normalizeVocabularySpelling(word.lemma || word.displayText), senses: word.senses ?? [], senseRecords: surface && !word.senseRecords?.length && word.id && word.senses?.[0] ? [{ id: `legacy:${word.id}`, translation: word.senses[0], translationLocale: word.translationLocale ?? "pt-BR" }] : word.senseRecords }))
    .filter((entry) => entry.lemma);
  const linguisticData = surface ? await analyzeSurfaceVocabulary(limited, language, knownVocabulary, nativeLanguageCode, { scope: options.surfaceScope, retryUnresolved: options.retryUnresolved, compact: options.compact }) : conversationId
    ? await analyzeConversationVocabulary(conversationId, limited, language, knownVocabulary, nativeLanguageCode)
    : await analyzeVocabulary(limited, language, knownVocabulary, nativeLanguageCode);
  const families = groupCandidatesByLemma(limited, linguisticData).map(family => surface && !family.translation ? { ...family, eligible: false } : family);
  const wordKeySets = existingWords.map((word) => ({
    word,
    keys: new Set([
      normalizeVocabularySpelling(word.lemma || word.displayText),
      ...(surface ? [] : [normalizeVocabularySpelling(word.displayText)]),
      ...(surface ? [] : parseVocabularyForms(word.formsJson).map(normalizeVocabularySpelling))
    ].filter(Boolean))
  }));
  const groups: VocabularyCandidateGroup[] = [];
  for (const family of families) {
    const match = wordKeySets.find(({ keys }) =>
      keys.has(family.lemma) || family.forms.some((form) => keys.has(normalizeVocabularySpelling(form)))
    );
    if (!match) {
      groups.push({ ...family, kind: "new_word" });
      continue;
    }
    // Palavra conhecida: só permanece no picker quando a análise marcou um
    // significado distinto dos sentidos cadastrados.
    if (!includeNewSenses) continue;
    const isNewSense = family.candidateIds.some((id) => linguisticData[id]?.isNewSense);
    if (!isNewSense) continue;
    const senses = match.word.senses ?? [];
    const translationKey = normalizeVocabularySpelling(family.translation);
    // Mesma tradução com redação diferente é falso positivo da IA: se a
    // tradução normalizada já existe como sentido, tratar como known_sense.
    if (translationKey && senses.some((sense) => normalizeVocabularySpelling(sense) === translationKey)) continue;
    groups.push({
      ...family,
      kind: "new_sense_of_existing",
      ...(match.word.id ? { existingWordId: match.word.id } : {}),
      ...(senses[0] ? { existingTranslation: senses[0] } : {})
    });
  }
  return Object.defineProperty(groups, "unresolvedCount", { value: surface ? limited.filter(candidate => !linguisticData[candidate.id]?.translation).length : 0, enumerable: false }) as VocabularyCandidateGroups;
}

// Explicit word selection is the only chat path that checks new meanings of known words.
export async function getSelectedVocabularyGroups(conversationId: string, messageId: string, selectedText: string) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  const policy = await conversationVocabularyPolicy(context.conversation);
  if (policy === WORD_COUNT_NEW_ONLY || policy === HUNT_WORDS_ONLY) return [];
  const message = context.messages.find(item => item.id === messageId);
  if (!message) throw new LearningStateError("Mensagem não encontrada.", 404);
  const language = context.profile?.fields.language_code ?? "en";
  const nativeLanguageCode = readSessionLanguageSnapshot(context.conversation.fields, language).nativeLanguageCode;
  const candidates = extractContextualVocabularyCandidates([message], context.corrections, language, nativeLanguageCode)
    .filter(candidate => candidate.normalized === normalizeVocabularySpelling(selectedText));
  if (!candidates.length) throw new LearningStateError("Selecione uma palavra da mensagem.", 422);
  const words = await getTeableClient().listRecordsWhereAll<WordFields>("words", [
    { field: "user_id", value: context.conversation.fields.user_id },
    { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
  ]);
  const sensesByWord = await listSensesByWordIds(words.map(word => word.id));
  return groupNewVocabularyCandidates(candidates, words.map(word => ({ id: word.id, lemma: word.fields.lemma,
    displayText: word.fields.display_text, formsJson: word.fields.forms_json,
    senses: knownSenseTranslations(word, sensesByWord.get(word.id)),
    senseRecords: (sensesByWord.get(word.id) ?? []).map(sense => ({ id: sense.id, translation: sense.fields.translation,
      translationLocale: sense.fields.translation_locale ?? 'pt-BR', context: sense.fields.example_sentence }))
  })), language, undefined, nativeLanguageCode, true);
}

export async function resolveConversationVocabularyModel(conversationId: string) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  return vocabularyModelForContext(context);
}

async function vocabularyModelForContext(context: NonNullable<Awaited<ReturnType<typeof getConversation>>>) {
  const sessions = await getTeableClient().listRecordsWhereAll<{ configuration_json?: string; conversation_id: string; user_id: string; language_profile_id: string }>("practiceSessions", [
    { field: "conversation_id", value: context.conversation.id },
    { field: "user_id", value: context.conversation.fields.user_id },
    { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
  ]);
  // Historical sessions without a creation-time marker keep their legacy model.
  for (const session of sessions) {
    try {
      const configuration: unknown = JSON.parse(session.fields.configuration_json ?? "{}");
      if (configuration && typeof configuration === "object" && "vocabularyModel" in configuration && configuration.vocabularyModel === "surface-v1") return "surface-v1" as const;
    } catch { /* A malformed historical configuration never opts into a new model. */ }
  }
  return "legacy" as const;
}

export async function getConversationVocabularyInput(conversationId: string, includeSenses = false): Promise<ConversationVocabularyInput & { words: ExistingVocabularyFamily[]; vocabularyModel: "surface-v1" | "legacy"; vocabularyPolicy: ConversationVocabularyPolicy }> {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  return vocabularyInputFromContext(context, includeSenses);
}

async function vocabularyInputFromContext(context: NonNullable<Awaited<ReturnType<typeof getConversation>>>, includeSenses = false): Promise<ConversationVocabularyInput & { words: ExistingVocabularyFamily[]; vocabularyModel: "surface-v1" | "legacy"; vocabularyPolicy: ConversationVocabularyPolicy }> {
  if (context.conversation.fields.status !== "completed") throw new LearningStateError("Finalize a conversa antes de escolher palavras.", 409);
  const language = context.profile?.fields.language_code ?? "en";
  const nativeLanguageCode = readSessionLanguageSnapshot(context.conversation.fields, language).nativeLanguageCode;
  const vocabularyModel = await vocabularyModelForContext(context);
  const vocabularyPolicy = await conversationVocabularyPolicy(context.conversation);
  if (vocabularyPolicy === HUNT_WORDS_ONLY) return { language, nativeLanguageCode, vocabularyModel, vocabularyPolicy, messages: [], corrections: [], words: [] };
  includeSenses = vocabularyPolicy !== WORD_COUNT_NEW_ONLY && (includeSenses || vocabularyModel === "surface-v1");
  const words = await getTeableClient().listRecordsWhereAll<WordFields>("words", [
    { field: "user_id", value: context.conversation.fields.user_id },
    { field: "language_profile_id", value: context.conversation.fields.language_profile_id }
  ]);
  const sensesByWord = includeSenses ? await listSensesByWordIds(words.map(word => word.id)) : new Map<string, TeableRecord<WordSenseFields>[]>();
  return { language, nativeLanguageCode, vocabularyModel, vocabularyPolicy,
    messages: context.messages.map(message => ({ id: message.id, fields: { role: message.fields.role, text: message.fields.text } })),
    corrections: context.corrections.map(correction => ({ fields: { message_id: correction.fields.message_id, original_text: correction.fields.original_text, corrected_text: correction.fields.corrected_text } })),
    words: words.map(word => ({ id: word.id, lemma: word.fields.lemma, displayText: word.fields.display_text, ...(vocabularyPolicy !== WORD_COUNT_NEW_ONLY ? { formsJson: word.fields.forms_json } : {}), translationLocale: word.fields.translation_locale,
      ...(includeSenses ? { senses: knownSenseTranslations(word, sensesByWord.get(word.id)), senseRecords: (sensesByWord.get(word.id) ?? []).map(sense => ({ id: sense.id, translation: sense.fields.translation, translationLocale: sense.fields.translation_locale ?? "pt-BR", context: sense.fields.example_sentence })) } : {}) }))
  };
}

export async function getConversationVocabularyGroups(conversationId: string, newCandidateIds?: string[], options: { includeNewSenses?: boolean } & VocabularyModelOptions = {}) {
  const context = await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  const input = await vocabularyInputFromContext(context, options.includeNewSenses);
  if (input.vocabularyPolicy === HUNT_WORDS_ONLY) return [] as VocabularyCandidateGroups;
  const senseUsedAt = context.conversation.fields.ended_at || context.conversation.fields.started_at;
  const surface = input.vocabularyModel === "surface-v1";
  options = { ...options, vocabularyModel: surface ? "surface-v1" : undefined, ...(surface ? { surfaceScope: { conversationId, userId: context.conversation.fields.user_id, profileId: context.conversation.fields.language_profile_id } } : {}) };
  const requested = newCandidateIds ? new Set(newCandidateIds) : null;
  // The device supplies IDs only; ownership, transcript and counts come from the server.
  const hybrid = input.vocabularyPolicy === WORD_COUNT_NEW_ONLY;
  if (hybrid) options = { ...options, compact: true };
  const knownSpellings = new Set(input.words.map(word => normalizeVocabularySpelling(word.lemma || word.displayText || '')));
  const candidates = extractContextualVocabularyCandidates(input.messages, input.corrections, input.language, input.nativeLanguageCode)
    .filter(candidate => candidate.source === "user" && (!hybrid || !knownSpellings.has(candidate.normalized)) && (!requested || requested.has(candidate.id) || requested.has(`${candidate.source}:${candidate.normalized}`)));
  // Hybrid credits do not depend on linguistic analysis. Overlap their existing
  // confirmation with discovery instead of adding database latency afterwards.
  const [groups] = await Promise.all([
    groupNewVocabularyCandidates(candidates, input.words, input.language, conversationId, input.nativeLanguageCode, !hybrid && (Boolean(options.includeNewSenses) || surface), options),
    surface && hybrid ? withVocabularySaveLock(conversationId, () => persistSelectedVocabulary(conversationId, [], true, { ...options, retryUnresolved: false }, context)) : Promise.resolve(),
  ]);
  if (surface && !hybrid) await withVocabularySaveLock(conversationId, () => persistSelectedVocabulary(conversationId, [], true, { ...options, retryUnresolved: false }, context));
  if (options.includeNewSenses && !surface) {
    // Only the completed-summary opt-in resolves known senses. Turn recording
    // remains deterministic and cheap. The shared analysis cache is reused by
    // the picker save, and occurrence identities prevent a second word credit.
    await withVocabularySaveLock(conversationId, async () => {
      const analysis = readVocabularyAnalysisCache(conversationId)?.analyses ?? {};
      for (const word of input.words) for (const sense of word.senseRecords ?? []) {
        const matching = candidates.filter(candidate => analysis[candidate.id]?.matchedSenseId === sense.id);
        if (!matching.length || !word.id) continue;
        await getTeableClient().recordVocabularyUsageDurably<WordUsageSummaryFields>({
          wordId: word.id, conversationId, forms: [...new Set(matching.map(candidate => candidate.text))],
          observedCount: matching.length, correctUseCount: matching.filter(candidate => candidate.correctOccurrenceCount > 0).length,
          correctionCount: matching.reduce((sum, candidate) => sum + candidate.incorrectOccurrenceCount, 0),
          usedAt: senseUsedAt || new Date().toISOString(), senseId: sense.id,
          desiredSenseUses: matching.filter(candidate => candidate.correctOccurrenceCount > 0).length,
          occurrences: matching.map(candidate => ({ id: candidate.id, correct: candidate.correctOccurrenceCount > 0, senseId: sense.id }))
        });
      }
      return { savedCount: 0, newWordCount: 0, updatedWordCount: 0, rejectedCount: 0, savedWords: [] };
    });
  }
  return groups;
}

/**
 * Traduções dos sentidos conhecidos da palavra, primário primeiro. Palavras ainda
 * não migradas para word_senses caem no sentido legado sintetizado de
 * words.translation, para que a análise continue com contexto durante a transição.
 */
function knownSenseTranslations(word: TeableRecord<WordFields>, senses: TeableRecord<WordSenseFields>[] | undefined) {
  if (senses?.length) {
    return [...senses]
      .sort((left, right) =>
        Number(Boolean(right.fields.is_primary)) - Number(Boolean(left.fields.is_primary)) ||
        Number(left.fields.sense_order ?? 1) - Number(right.fields.sense_order ?? 1)
      )
      .map((sense) => (sense.fields.translation ?? "").trim())
      .filter(Boolean);
  }
  const legacy = synthesizeLegacySense(word).translation.trim();
  return legacy ? [legacy] : [];
}

// Canonicalize explicit grammatical aliases only; unknown labels stay distinct.
function vocabularyPartOfSpeechIdentity(value: string) {
  const label = normalizeVocabularySpelling(value);
  const aliases: Record<string, string> = {
    article: "determiner", det: "determiner", art: "determiner",
    n: "noun", v: "verb", adj: "adjective", adv: "adverb",
    pron: "pronoun", prep: "preposition", conj: "conjunction", interj: "interjection"
  };
  return Object.hasOwn(aliases, label) ? aliases[label] : label;
}

function groupCandidatesByLemma(
  candidates: VocabularyCandidate[],
  linguisticData: Record<string, VocabularyLinguisticData>
) {
  const groups = new Map<string, VocabularyCandidateFamily>();
  const explicitClasses = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const linguistic = linguisticData[candidate.id];
    if (!linguistic || linguistic.matchedSenseId) continue;
    const partOfSpeech = vocabularyPartOfSpeechIdentity(linguistic.partOfSpeech ?? "");
    if (!partOfSpeech) continue;
    const lemma = normalizeVocabularySpelling(linguistic.lemma) || candidate.normalized;
    const glossKey = JSON.stringify([lemma, normalizeVocabularySpelling(linguistic.translation)]);
    const classes = explicitClasses.get(glossKey) ?? new Set<string>();
    classes.add(partOfSpeech);
    explicitClasses.set(glossKey, classes);
  }
  for (const candidate of candidates) {
    const linguistic = linguisticData[candidate.id] ?? {
      lemma: candidate.normalized,
      translation: "",
      partOfSpeech: ""
    };
    const lemma = normalizeVocabularySpelling(linguistic.lemma) || candidate.normalized;
    const translation = normalizeVocabularySpelling(linguistic.translation);
    const classes = explicitClasses.get(JSON.stringify([lemma, translation]));
    // Missing POS can join one unambiguous explicit class, but cannot choose
    // between noun/adjective senses with an identical gloss (orange/laranja).
    const partOfSpeech = vocabularyPartOfSpeechIdentity(linguistic.partOfSpeech ?? "") ||
      (classes?.size === 1 ? [...classes][0] : "");
    // Stored sense IDs remain authoritative and separate from inferred groups.
    const senseIdentity = linguistic.matchedSenseId ?? JSON.stringify([translation, partOfSpeech]);
    const familyKey = JSON.stringify([lemma, senseIdentity]);
    const existing = groups.get(familyKey);
    if (existing) {
      existing.forms = uniqueVocabularyForms([...existing.forms, candidate.text]);
      existing.candidateIds.push(candidate.id);
      existing.occurrenceCount += candidate.occurrenceCount;
      existing.correctOccurrenceCount += candidate.correctOccurrenceCount;
      existing.incorrectOccurrenceCount += candidate.incorrectOccurrenceCount;
      existing.eligible = existing.eligible || candidate.eligible;
      if (candidate.source === "user") existing.source = "user";
      if (!existing.translation && linguistic.translation) existing.translation = linguistic.translation;
      if (!existing.partOfSpeech && linguistic.partOfSpeech) existing.partOfSpeech = linguistic.partOfSpeech;
      continue;
    }
    groups.set(familyKey, {
      id: `lemma:${lemma}:${senseIdentity}`,
      lemma,
      displayText: lemma,
      translation: linguistic.translation,
      partOfSpeech: linguistic.partOfSpeech,
      forms: uniqueVocabularyForms([candidate.text]),
      source: candidate.source,
      candidateIds: [candidate.id],
      occurrenceCount: candidate.occurrenceCount,
      correctOccurrenceCount: candidate.correctOccurrenceCount,
      incorrectOccurrenceCount: candidate.incorrectOccurrenceCount,
      eligible: candidate.eligible
    });
  }
  return [...groups.values()].map((group) => ({
    ...group,
    candidateIds: group.candidateIds.filter((id) => candidates.find((candidate) => candidate.id === id)?.eligible)
  })).filter((group) => group.candidateIds.length > 0);
}

function uniqueVocabularyForms(forms: string[]) {
  const seen = new Set<string>();
  return forms.filter((form) => {
    const key = normalizeVocabularySpelling(form);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function saveSelectedVocabulary(conversationId: string, candidateIds: string[], options: VocabularyModelOptions = {}) {
  return withVocabularySaveLock(conversationId, () => persistSelectedVocabulary(conversationId, candidateIds, false, options));
}

// Known words are credited automatically during practice; the picker remains
// reserved for additions. Use the same lock and per-conversation summaries so
// retries and the later manual save cannot count the same occurrences twice.
export async function recordKnownVocabularyUsage(conversationId: string, options: VocabularyModelOptions = {}, completedContext?: NonNullable<Awaited<ReturnType<typeof getConversation>>>) {
  return withVocabularySaveLock(conversationId, () => persistSelectedVocabulary(conversationId, [], true, options, completedContext));
}

async function withVocabularySaveLock(conversationId: string, operation: () => ReturnType<typeof persistSelectedVocabulary>) {
  const previous = vocabularySaveLocks.get(conversationId) ?? Promise.resolve(undefined);
  const current = previous.catch(() => undefined).then(operation);
  vocabularySaveLocks.set(conversationId, current);
  try {
    return await current;
  } finally {
    if (vocabularySaveLocks.get(conversationId) === current) vocabularySaveLocks.delete(conversationId);
  }
}

async function persistSelectedVocabulary(conversationId: string, candidateIds: string[], knownOnly = false, options: VocabularyModelOptions = {}, completedContext?: NonNullable<Awaited<ReturnType<typeof getConversation>>>) {
  const startedAt = Date.now();
  const context = completedContext ?? await getConversation(conversationId);
  if (!context) throw new LearningStateError("Conversa não encontrada.", 404);
  const surface = options.confirmedHuntPolicy || await vocabularyModelForContext(context) === "surface-v1";
  const policy = options.confirmedHuntPolicy ? HUNT_WORDS_ONLY : await conversationVocabularyPolicy(context.conversation);
  const huntOnly = policy === HUNT_WORDS_ONLY;
  const hybrid = policy === WORD_COUNT_NEW_ONLY;
  // The persisted creation policy also protects direct/stale picker requests.
  if (huntOnly && !knownOnly) throw new LearningStateError("Esta conversa reforça apenas as palavras propostas no início.", 409);
  const hunts = huntOnly ? parseHuntWords(context.conversation.fields.hunt_words) : [];
  if (huntOnly && !hunts.length) return { savedCount: 0, newWordCount: 0, updatedWordCount: 0, rejectedCount: 0, savedWords: [], vocabularyPolicy: HUNT_WORDS_ONLY };
  if (hybrid) options = { ...options, compact: true };
  if (!knownOnly && context.conversation.fields.status !== "completed") {
    throw new LearningStateError("Finalize a conversa antes de salvar palavras.", 409);
  }
  const language = context.profile?.fields.language_code ?? "en";
  const nativeLanguageCode = readSessionLanguageSnapshot(context.conversation.fields, language).nativeLanguageCode;

  const client = getTeableClient();
  const scope = { userId: context.conversation.fields.user_id, profileId: context.conversation.fields.language_profile_id };
  const scopeFilters = [
    { field: "user_id", value: scope.userId },
    { field: "language_profile_id", value: scope.profileId }
  ];
  const [existingWords, usageSummaries, userRecord] = await Promise.all([
    client.listRecordsWhereAll<WordFields>("words", scopeFilters, huntOnly ? { idIn: hunts.map(hunt => hunt.wordId) } : undefined),
    client.listRecordsWhere<WordUsageSummaryFields>("wordUsageSummaries", "conversation_id", conversationId),
    hybrid || huntOnly ? Promise.resolve(undefined) : client.getRecord<UserFields>("users", scope.userId).catch(() => undefined)
  ]);
  const timeZone = userRecord?.fields.timezone ?? "UTC";
  const now = new Date().toISOString();
  const reviewDue = new Date(Date.now() + 7 * 86400000).toISOString();
  const scopedWords = existingWords;
  if ((hybrid || huntOnly) && knownOnly) {
    const targetIds = new Set(hunts.map(word => word.wordId));
    const countedWords = huntOnly ? scopedWords.filter(word => targetIds.has(word.id)) : scopedWords;
    const localValidation = huntOnly ? buildHuntCompletion({ messages: context.messages, corrections: context.corrections, language, huntWords: hunts.filter(hunt => countedWords.some(word => word.id === hunt.wordId)).map(hunt => ({ ...hunt, lemma: countedWords.find(word => word.id === hunt.wordId)!.fields.lemma || hunt.lemma })) }) : undefined;
    const plan = localValidation?.plan ?? buildChatVocabularyPlan({ messages: context.messages, corrections: context.corrections, language, knownSpellings: countedWords.map(word => word.fields.lemma || word.fields.display_text || ''), inventoryVersion: 'server' });
    // The device computes the preview; durable credits are verified against stored messages.
    const localCountsConfirmed = Boolean(localValidation && JSON.stringify(options.completionPreview) === JSON.stringify(localValidation.preview));
    if (plan.segmentation === 'unsupported') throw new LearningStateError('Não foi possível reconhecer as palavras neste idioma.', 503);
    const wordsBySpelling = new Map(countedWords.map(word => [normalizeVocabularySpelling(word.fields.lemma || word.fields.display_text || ''), word]));
    let savedCount = 0;
    const savedWords: { wordId: string; displayText: string; translation: string; candidateIds: string[] }[] = [];
    const pending: VocabularyUsageInput[] = [];
    const dates = new Map(context.messages.map(row => [row.id, row.fields.created_at]));
    for (const group of plan.known) {
      // Corrections remain in the chat history; a zero-credit observation must
      // not create a summary row that the new UI would call reinforced.
      if (huntOnly && group.eligibleCount === 0) continue;
      const word = wordsBySpelling.get(group.normalized)!;
      const previous = usageSummaries.find(row => row.fields.usage_key === wordUsageKey(word.id, conversationId));
      const occurrences = group.occurrences.map(row => ({ id: row.id, correct: row.eligible }));
      const timestamps = group.occurrences.filter(row => !group.eligibleCount || row.eligible).map(row => Date.parse(dates.get(row.messageId) ?? '')).filter(Number.isFinite);
      const usedAt = timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : undefined;
      if (!usedAt) throw new LearningStateError('Não foi possível confirmar a data dos usos.', 503);
      const credit: VocabularyUsageInput = { wordId: word.id, conversationId,
        forms: [...new Set(group.occurrences.map(row => row.text))], observedCount: group.observedCount,
        correctUseCount: group.eligibleCount, correctionCount: group.incorrectCount, usedAt,
        firstUsedAt: new Date(Math.min(...timestamps)).toISOString(), desiredSenseUses: 0, occurrences };
      if (!knownVocabularyCreditConfirmed(previous?.fields, credit)) pending.push(credit);
      savedWords.push({ wordId: word.id, displayText: word.fields.display_text || group.text, translation: word.fields.translation, candidateIds: occurrences.map(row => row.id) });
    }
    // Bounded atomic batches replace one network round trip per word. The
    // existing durable credit function remains authoritative for each entry.
    for (let offset = 0; offset < pending.length; offset += 200) {
      const persisted = await client.recordKnownVocabularyUsageBatch<WordUsageSummaryFields>(conversationId, pending.slice(offset, offset + 200));
      for (const row of persisted) {
        const previous = usageSummaries.find(old => old.fields.word_id === row.fields.word_id);
        savedCount += Math.max(0, Number(row.fields.observed_count ?? 0) - Number(previous?.fields.observed_count ?? 0));
      }
    }
    return { savedCount, newWordCount: 0, updatedWordCount: savedWords.length, rejectedCount: 0, savedWords, vocabularyPolicy: policy, localCountsConfirmed };
  }
  const allOccurrences = extractVocabularyOccurrences(context.messages, context.corrections, language, nativeLanguageCode);
  const contextualCandidates = extractContextualVocabularyCandidates(context.messages, context.corrections, language, nativeLanguageCode)
    .filter(candidate => candidate.source === "user");
  const allowed = new Map(contextualCandidates.map(item => [item.id, item]));
  const requested = new Set(candidateIds);
  if (!knownOnly && candidateIds.some(id => id.startsWith("occ:") && !allowed.has(id))) {
    throw new LearningStateError("Palavra selecionada não pertence a esta conversa.", 422);
  }
  let selected = rankVocabularyCandidates(contextualCandidates.filter(candidate =>
    requested.has(candidate.id) || requested.has(`${candidate.source}:${candidate.normalized}`)
  ));
  if (!surface) selected = selected.slice(0, MAX_VOCABULARY_CANDIDATES);
  if (surface) selected = selected.filter(candidate => candidate.correctOccurrenceCount > 0);
  if (!knownOnly && !selected.length) throw new LearningStateError("Selecione ao menos uma palavra.", 400);

  // Revalidate the inventory at save time. A formerly unknown spelling that
  // another device adopted must not silently gain another meaning here.
  if (hybrid && !knownOnly) selected = selected.filter(candidate => !scopedWords.some(word =>
    normalizeVocabularySpelling(word.fields.lemma || word.fields.display_text || '') === candidate.normalized));
  if (hybrid && !knownOnly && !selected.length) return persistSelectedVocabulary(conversationId, [], true, options, context);
  const knownAnalysis: Record<string, VocabularyLinguisticData> = {};
  if (knownOnly) {
    selected = [...allowed.values()].filter((candidate) => {
      const word = scopedWords.find((item) => {
        const keys = [item.fields.lemma || item.fields.display_text, ...(surface ? [] : [item.fields.display_text, ...parseVocabularyForms(item.fields.forms_json)])].map(normalizeVocabularySpelling);
        return keys.includes(candidate.normalized) || (!surface && isVocabularyInflectionOf(candidate.normalized, item.fields.lemma, language));
      });
      if (!word || candidate.correctOccurrenceCount === 0) return false;
      knownAnalysis[candidate.id] = { lemma: word.fields.lemma, translation: word.fields.translation, partOfSpeech: word.fields.part_of_speech };
      return true;
    });
    if (!selected.length) return { savedCount: 0, newWordCount: 0, updatedWordCount: 0, rejectedCount: 0 };
  }
  const sensesByWord = knownOnly && !surface ? new Map<string, TeableRecord<WordSenseFields>[]>() : await listSensesByWordIds(scopedWords.map((word) => word.id));
  const analysisStartedAt = Date.now();
  const analyze = surface ? (_conversationId: string, candidates: VocabularyCandidate[], language: string, known: KnownVocabularyEntry[], native: NativeLanguageCode) => analyzeSurfaceVocabulary(candidates, language, known, native, { scope: { conversationId, userId: scope.userId, profileId: scope.profileId }, retryUnresolved: options.retryUnresolved, compact: options.compact }) : analyzeConversationVocabulary;
  const linguisticData = knownOnly && !surface ? knownAnalysis : await analyze(
    conversationId,
    selected,
    language,
    scopedWords
      .map((word) => ({
        lemma: normalizeVocabularySpelling(word.fields.lemma || word.fields.display_text),
        senses: knownSenseTranslations(word, sensesByWord.get(word.id)),
      senseRecords: surface && !sensesByWord.get(word.id)?.length && word.fields.translation ? [{ id: `legacy:${word.id}`, translation: word.fields.translation, translationLocale: word.fields.translation_locale ?? "pt-BR" }] : (sensesByWord.get(word.id) ?? []).map(sense => ({ id: sense.id, translation: sense.fields.translation, translationLocale: sense.fields.translation_locale ?? "pt-BR", context: sense.fields.example_sentence }))
      }))
      .filter((entry) => entry.lemma),
    nativeLanguageCode
  );
  if (surface) for (const candidate of selected) {
    const analysis = linguisticData[candidate.id];
    const legacy = scopedWords.find(word => analysis?.matchedSenseId === `legacy:${word.id}`);
    if (legacy) analysis.translation = legacy.fields.translation;
  }
  if (surface) selected = selected.filter(candidate => Boolean(linguisticData[candidate.id]?.translation) && (!knownOnly || Boolean(linguisticData[candidate.id]?.matchedSenseId)));
  const analysisMs = Date.now() - analysisStartedAt;
  let savedCount = 0;
  let newWordCount = 0;
  let rejectedCount = 0;
  let updatedWordCount = 0;

  let needsGeneralReconciliation = false;
  const newlyCreatedWordIds = new Set<string>();
  const adoptedWordIds = new Set<string>();
  const savedWords: { wordId: string; displayText: string; translation: string; candidateIds: string[] }[] = [];
  const families = groupCandidatesByLemma(selected, linguisticData);
  // Validate the displayed dictionary pairs in batches, preserving the same
  // independent review while avoiding one store/AI round trip per word.
  const verificationStartedAt = Date.now();
  const verificationIds = new Map(families.map(family => [family.id, families.filter(sibling => sibling.lemma === family.lemma).length === 1 ? family.lemma : family.id]));
  const familyVerdicts = knownOnly ? new Map() : await verifyVocabularyMeanings(families.filter(family => family.translation).map(family => {
    const keys = new Set([family.lemma, ...family.forms.map(normalizeVocabularySpelling)]);
    const existing = existingWords.find(item => surface ? normalizeVocabularySpelling(item.fields.lemma || item.fields.display_text) === family.lemma :
      matchesCanonicalVocabularyKey(item.fields.canonical_key, canonicalVocabularyKey(scope.userId, scope.profileId, family.lemma)) ||
      keys.has(normalizeVocabularySpelling(item.fields.lemma || item.fields.display_text)) ||
      (!surface && parseVocabularyForms(item.fields.forms_json).some(form => keys.has(normalizeVocabularySpelling(form))))
    );
    return { id: verificationIds.get(family.id)!, lemma: existing?.fields.display_text || existing?.fields.lemma || family.lemma,
      translation: family.translation, partOfSpeech: family.partOfSpeech };
  }), language, nativeLanguageCode);

  const verificationMs = Date.now() - verificationStartedAt;
  const persistenceStartedAt = Date.now();
  for (const family of families) {
    const familyCandidates = selected.filter((candidate) => family.candidateIds.includes(candidate.id));
    const candidateKeys = new Set(familyCandidates.map(candidate => candidate.id));
    const relevant = allOccurrences.filter((occurrence) =>
      candidateKeys.has(vocabularyOccurrenceId(occurrence))
    );
    if (!relevant.length) continue;
    rejectedCount += familyCandidates.reduce((sum, candidate) => sum + candidate.incorrectOccurrenceCount, 0);
    const canonicalKey = canonicalVocabularyKey(scope.userId, scope.profileId, family.lemma);
    const forms = uniqueVocabularyForms([...family.forms, ...relevant.map((occurrence) => occurrence.text)]);
    let correctUseCount = relevant.filter((occurrence) => occurrence.source === "user" && occurrence.wasCorrect).length;
    const familyKeys = new Set([family.lemma, ...family.forms.map(normalizeVocabularySpelling)]);
    let word = existingWords.find((item) => surface ? normalizeVocabularySpelling(item.fields.lemma || item.fields.display_text) === family.lemma :
      matchesCanonicalVocabularyKey(item.fields.canonical_key, canonicalKey) ||
        familyKeys.has(normalizeVocabularySpelling(item.fields.lemma || item.fields.display_text)) ||
        (!surface && parseVocabularyForms(item.fields.forms_json).some((form) => familyKeys.has(normalizeVocabularySpelling(form))))
    );
    if (!knownOnly && family.translation) {
      if (familyVerdicts.get(verificationIds.get(family.id))?.verdict !== "valid") continue;
    }
    let createdWord = false;
    if (!word) {
      // A word without a translation is worse than no word: the Palavras tab
      // would show a permanent placeholder. The candidate stays available in
      // future conversations, when the AI analysis may succeed.
      if (!family.translation) {
        console.error(
          `Skipping new vocabulary word without translation (conversation ${conversationId}): "${family.lemma}" (${familyCandidates.length} candidate(s)).`
        );
        continue;
      }
      const fields: WordFields & { vocabulary_adopted_from_conversation_id: string } = {
        vocabulary_adopted_from_conversation_id: conversationId,
        Name: family.lemma,
        user_id: scope.userId,
        language_profile_id: scope.profileId,
        lemma: family.lemma,
        canonical_key: canonicalKey,
        display_text: family.lemma,
        forms_json: JSON.stringify(forms),
        translation: family.translation,
        translation_locale: nativeLanguageCode,
        part_of_speech: family.partOfSpeech,
        familiarity_score: correctUseCount > 0 ? 1 : 0,
        total_uses: 0,
        last_used_at: surface ? latestSurfaceUseAt(relevant, context) : now,
        first_used_at: surface ? surfaceUseAt(relevant, context, "first") : now,
        review_due_at: reviewDue
      };
      try {
        word = await client.createRecord<WordFields>("words", fields);
        createdWord = true;
        newlyCreatedWordIds.add(word.id);
        existingWords.push(word);
      } catch (error) {
        if (!(error instanceof TeableRequestError) || ![400, 409, 422].includes(error.status)) throw error;
        const refreshed = await client.listRecordsWhereAll<WordFields>("words", scopeFilters);
        word = refreshed.find((item) => matchesCanonicalVocabularyKey(item.fields.canonical_key, canonicalKey));
        if (!word) throw error;
      }
    }
    if (hybrid && !knownOnly && !createdWord && !newlyCreatedWordIds.has(word.id)) { needsGeneralReconciliation = true; continue; }
    const resolvedWord = word;
    const wordSenses = sensesByWord.get(resolvedWord.id) ?? [];
    const translationBeforeSave = (resolvedWord.fields.translation ?? "").trim();
    const usageKey = wordUsageKey(resolvedWord.id, conversationId);
    const existingUsage = usageSummaries.find((summary) => summary.fields.usage_key === usageKey);
    const previousObservedCount = Number(existingUsage?.fields.observed_count ?? 0);
    const senseCorrectUseCount = correctUseCount;
    const wordCandidateKeys = new Set(families.filter(sibling => sibling.lemma === family.lemma).flatMap(sibling => sibling.candidateIds));
    const wordOccurrences = allOccurrences.filter(occurrence => wordCandidateKeys.has(vocabularyOccurrenceId(occurrence)));
    correctUseCount = wordOccurrences.filter(occurrence => occurrence.source === "user" && occurrence.wasCorrect).length;
    // A later picker save may select only one of the already credited forms.
    correctUseCount = Math.max(correctUseCount, Number(existingUsage?.fields.correct_use_count ?? 0));

    const dueTime = resolvedWord.fields.review_due_at ? new Date(resolvedWord.fields.review_due_at).getTime() : 0;
    const implicitReview = !surface && correctUseCount > 0 && resolvedWord.fields.review_state === "review" && dueTime > 0 && dueTime <= Date.now()
      ? calculateAdaptiveReview(resolvedWord.fields, [{ rating: "good" }], new Date(now), timeZone, resolvedWord.id)
      : null;
    const wordUpdate: Partial<WordFields> = {
      ...(!resolvedWord.fields.translation && family.translation ? { translation: family.translation, translation_locale: nativeLanguageCode } : {}),
      ...(!resolvedWord.fields.part_of_speech && family.partOfSpeech ? { part_of_speech: family.partOfSpeech } : {}),
      ...(implicitReview ? { ...reviewToWordFields(implicitReview), implicit_review_at: now } : {})
    };
    // Captura de sentidos: palavra nova ganha o sentido primário; palavra
    // existente com significado novo ganha um sentido não-primário, sem tocar
    // em words.translation (cache do primário).
    const filledTranslation = !translationBeforeSave && family.translation ? family.translation.trim() : "";
    const senseBase = {
      user_id: scope.userId,
      word_id: resolvedWord.id,
      part_of_speech: family.partOfSpeech,
      example_sentence: relevant[0]?.context ?? "",
      source: "chat" as const,
      translation_locale: nativeLanguageCode,
      review_due_at: reviewDue,
      review_state: "new" as const,
      created_at: now
    };
    const senseKeyForEntry = surface ? canonicalSurfaceSenseKey : canonicalSenseKey;
    let senseToCreate: WordSenseFields | null = null;
    if (createdWord) {
      senseToCreate = {
        ...senseBase,
        sense_key: senseKeyForEntry(scope.userId, scope.profileId, family.lemma, family.translation),
        translation: family.translation,
        is_primary: true,
        sense_order: 1,
        total_uses: 0
      };
    } else if ((!knownOnly || surface) && !wordSenses.length && (filledTranslation || family.translation === translationBeforeSave)) {
      // Buraco do backfill: a palavra não tinha sentido nem tradução; a
      // tradução que acabou de preencher words.translation vira o primário.
      senseToCreate = {
        ...senseBase,
        sense_key: senseKeyForEntry(scope.userId, scope.profileId, family.lemma, filledTranslation || family.translation),
        translation: filledTranslation || family.translation,
        is_primary: true,
        sense_order: 1,
        total_uses: 0
      };
    } else if (family.translation && (newlyCreatedWordIds.has(resolvedWord.id) || family.candidateIds.some((id) => linguisticData[id]?.isNewSense))) {
      const senseKey = senseKeyForEntry(scope.userId, scope.profileId, family.lemma, family.translation);
      // Dedupe por sense_key/tradução normalizada: falso positivo da IA vira
      // known_sense mesmo que a análise diga new_sense.
      const alreadyKnown = wordSenses.some((sense) =>
        matchesCanonicalSenseKey(sense.fields.sense_key, senseKey) ||
        normalizeVocabularySpelling(sense.fields.translation ?? "") === normalizeVocabularySpelling(family.translation)
      );
      if (!alreadyKnown) {
        senseToCreate = {
          ...senseBase,
          sense_key: senseKey,
          translation: family.translation,
          is_primary: false,
          sense_order: nextSenseOrderFromList(wordSenses),
          total_uses: 0
        };
      }
    }
    // Metadata may be retried independently. Usage counters and their ledger
    // are committed together by PostgreSQL, with the word row locked.
    if (Object.keys(wordUpdate).length) await client.updateRecord<WordFields>("words", resolvedWord.id, wordUpdate);
    const createdSense = senseToCreate ? await createWordSense(senseToCreate) : null;
    if (createdSense) {
      const allSenses = [...wordSenses, createdSense];
      sensesByWord.set(resolvedWord.id, allSenses);
      if (wordSenses.length) await client.updateRecord<WordFields>("words", resolvedWord.id, aggregateSenseReviewToWordFields(allSenses));
    }
    const familySenseKey = senseKeyForEntry(scope.userId, scope.profileId, family.lemma, family.translation);
    const matchedIds = new Set(family.candidateIds.map(id => linguisticData[id]?.matchedSenseId).filter(Boolean));
    const matchedSense = knownOnly && !surface ? null : createdSense ?? wordSenses.find(sense => matchedIds.has(sense.id)) ?? wordSenses.find(sense =>
      matchesCanonicalSenseKey(sense.fields.sense_key, familySenseKey) ||
      normalizeVocabularySpelling(sense.fields.translation ?? "") === normalizeVocabularySpelling(family.translation)
    );
    const persisted = await client.recordVocabularyUsageDurably<WordUsageSummaryFields>({
      wordId: resolvedWord.id, conversationId, forms,
      observedCount: Math.max(previousObservedCount, wordOccurrences.length), correctUseCount,
      correctionCount: familyCandidates.reduce((sum, candidate) => sum + candidate.incorrectOccurrenceCount, 0),
      usedAt: surface ? latestSurfaceUseAt(relevant, context) : now, firstUsedAt: surface ? surfaceUseAt(relevant, context, "first") : now, senseId: matchedSense?.id, desiredSenseUses: matchedSense ? senseCorrectUseCount : 0,
      occurrences: relevant.map(occurrence => ({ id: vocabularyOccurrenceId(occurrence), correct: occurrence.source === "user" && occurrence.wasCorrect, senseId: matchedSense?.id }))
    });
    if (existingUsage) Object.assign(existingUsage, persisted);
    else usageSummaries.push(persisted);
    savedWords.push({ wordId: resolvedWord.id, displayText: resolvedWord.fields.display_text || family.lemma,
      translation: family.translation || resolvedWord.fields.translation, candidateIds: [...new Set(familyCandidates.map(candidate => requested.has(`${candidate.source}:${candidate.normalized}`) ? `${candidate.source}:${candidate.normalized}` : candidate.id))] });
    savedCount += Math.max(0, Number(persisted.fields.observed_count ?? 0) - previousObservedCount);
    if ((resolvedWord.fields as WordFields & { vocabulary_adopted_from_conversation_id?: string }).vocabulary_adopted_from_conversation_id === conversationId) {
      adoptedWordIds.add(resolvedWord.id);
      newWordCount = adoptedWordIds.size;
    } else updatedWordCount += 1;
  }
  if (hybrid && needsGeneralReconciliation) {
    const reconciled = await persistSelectedVocabulary(conversationId, [], true, options, context);
    savedCount += reconciled.savedCount;
    updatedWordCount += reconciled.updatedWordCount;
    for (const row of reconciled.savedWords ?? []) if (!savedWords.some(saved => saved.wordId === row.wordId)) savedWords.push(row);
  }
  if (knownOnly) return { savedCount, newWordCount, updatedWordCount, rejectedCount, savedWords };
  try {
    await client.applyVocabularyAdoptionsToFeedback(conversationId);
  } catch (error) {
    console.warn("Words were saved but the daily feedback word count could not be updated.", error);
  }
  console.info("[vocabulary-save]", { selectedCount: selected.length, savedWordCount: savedWords.length,
    analysisMs, verificationMs, persistenceMs: Date.now() - persistenceStartedAt, totalMs: Date.now() - startedAt });
  return { savedCount, newWordCount, updatedWordCount, rejectedCount, savedWords };
}

function wordUsageKey(wordId: string, conversationId: string) {
  return JSON.stringify([wordId, conversationId]);
}

/**
 * Normalize case and Unicode when comparing stored keys. Keep diacritics:
 * distinct dictionary entries such as Spanish si/sí must not be merged.
 */
function matchesCanonicalVocabularyKey(storedKey: string | undefined, canonicalKey: string) {
  if (!storedKey) return false;
  if (storedKey === canonicalKey) return true;
  try {
    const parsed = JSON.parse(storedKey) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 3) return false;
    const [userId, profileId, lemma] = parsed;
    if (typeof userId !== "string" || typeof profileId !== "string" || typeof lemma !== "string") return false;
    return canonicalVocabularyKey(userId, profileId, lemma) === canonicalKey;
  } catch {
    return false;
  }
}

/**
 * Puts learner-produced words first, then orders by frequency, so the
 * candidate cap keeps the words the learner actually used most.
 */
function rankVocabularyCandidates(candidates: VocabularyCandidate[]) {
  return [...candidates].sort((left, right) => {
    if (left.source !== right.source) return left.source === "user" ? -1 : 1;
    return right.occurrenceCount - left.occurrenceCount;
  });
}

async function analyzeConversationVocabulary(
  conversationId: string,
  candidates: VocabularyCandidate[],
  language: string,
  knownVocabulary: KnownVocabularyEntry[] = [],
  nativeLanguageCode: NativeLanguageCode = "pt-BR"
) {
  const cached = readVocabularyAnalysisCache(conversationId);
  const missing = candidates.filter((candidate) => !cached?.analyses[candidate.id]?.translation);
  currentVocabularyTelemetry()?.count("memory_hit", candidates.length - missing.length);
  currentVocabularyTelemetry()?.count("cache_miss", missing.length);
  const analyzed = missing.length ? await analyzeVocabulary(missing, language, knownVocabulary, nativeLanguageCode) : {};
  const analyses = { ...cached?.analyses, ...analyzed };
  if (Object.keys(analyses).length) writeVocabularyAnalysisCache(conversationId, analyses);
  return Object.fromEntries(candidates.map((candidate) => [candidate.id, analyses[candidate.id] ?? {
    lemma: fallbackVocabularyLemma(candidate.normalized, language),
    translation: "",
    partOfSpeech: ""
  }])) as Record<string, VocabularyLinguisticData>;
}

function readVocabularyAnalysisCache(conversationId: string) {
  const prefix = `${conversationId}:`;
  let freshest: VocabularyAnalysisCacheEntry | undefined;
  for (const [key, entry] of vocabularyAnalysisCache) {
    if (!key.startsWith(prefix)) continue;
    if (entry.expiresAt <= Date.now()) {
      vocabularyAnalysisCache.delete(key);
      continue;
    }
    if (!freshest || entry.expiresAt > freshest.expiresAt) freshest = entry;
  }
  return freshest;
}

function writeVocabularyAnalysisCache(conversationId: string, analyses: Record<string, VocabularyLinguisticData>) {
  const key = `${conversationId}:${stableVocabularyAnalysisHash(Object.keys(analyses))}`;
  for (const [existingKey, entry] of vocabularyAnalysisCache) {
    if (entry.expiresAt <= Date.now() || (existingKey.startsWith(`${conversationId}:`) && existingKey !== key)) {
      vocabularyAnalysisCache.delete(existingKey);
    }
  }
  while (vocabularyAnalysisCache.size >= MAX_VOCABULARY_ANALYSIS_CACHE_ENTRIES) {
    const oldestKey = vocabularyAnalysisCache.keys().next().value;
    if (!oldestKey) break;
    vocabularyAnalysisCache.delete(oldestKey);
  }
  vocabularyAnalysisCache.set(key, { expiresAt: Date.now() + VOCABULARY_ANALYSIS_CACHE_TTL_MS, analyses });
}

function stableVocabularyAnalysisHash(ids: string[]) {
  let hash = 5381;
  const value = [...ids].sort().join("|");
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

async function analyzeVocabulary(candidates: VocabularyCandidate[], language: string, knownVocabulary: KnownVocabularyEntry[] = [], nativeLanguageCode: NativeLanguageCode = "pt-BR") {
  const inherited = currentVocabularyTelemetry();
  const telemetry = inherited ?? createVocabularyTelemetry();
  try {
    const merged = Object.fromEntries(candidates.map((candidate) => [candidate.id, {
      lemma: fallbackVocabularyLemma(candidate.normalized, language),
      translation: "",
      partOfSpeech: ""
    }])) as Record<string, VocabularyLinguisticData>;
    // Batching keeps each response small enough to avoid the truncated JSON that
    // used to push every candidate silently onto the fallback lemma. Chunks run
    // with small concurrency so a full conversation analysis stays inside the
    // picker wait without hammering the provider's per-key rate limit.
    // Sense identity carries longer prompts/answers than fresh-word dictionary
    // glosses. Isolate those occurrences so a large fresh batch cannot consume
    // their response budget or turn a failed batch into lexical-only analysis.
    const knownCandidates: VocabularyCandidate[] = [];
    const freshCandidates: VocabularyCandidate[] = [];
    for (const candidate of candidates) {
      const known = knownVocabulary.some(entry => candidate.normalized === entry.lemma || isVocabularyInflectionOf(candidate.normalized, entry.lemma, language));
      (known ? knownCandidates : freshCandidates).push(candidate);
    }
    const chunks: VocabularyCandidate[][] = [];
    for (const [items, size] of [[knownCandidates, KNOWN_VOCABULARY_ANALYSIS_CHUNK_SIZE], [freshCandidates, VOCABULARY_ANALYSIS_CHUNK_SIZE]] as const) {
      for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
    }
    const chunkResults: Record<string, VocabularyLinguisticData>[] = [];
    await runWithConcurrency(
      VOCABULARY_ANALYSIS_CONCURRENCY,
      chunks.length,
      async (chunkIndex) => {
        const chunk = chunks[chunkIndex];
        const result = await telemetry.measure("analysis", chunk.length, () => analyzeVocabularyChunk(chunk, language, knownVocabulary, nativeLanguageCode, telemetry));
        telemetry.count("fallback", chunk.filter(candidate => !result[candidate.id]?.translation).length);
        chunkResults.push(result);
      }
    );
    const analyzedIds = new Set(chunkResults.flatMap(result => Object.keys(result)));
    const canonicalRepairIds = new Set(freshCandidates.filter(candidate => !analyzedIds.has(candidate.id)).map(candidate => candidate.id));
    for (const result of chunkResults) Object.assign(merged, result);
    // Changing a surface form to its lemma does not make its gloss invalid:
    // bought -> buy/comprar is already a dictionary pair. Preserve it only after
    // independent review; contextual conjugations (buy/comprei) still need repair.
    const inflected = candidates.filter(candidate => merged[candidate.id]?.translation &&
      normalizeVocabularySpelling(merged[candidate.id].lemma) !== candidate.normalized);
    if (inflected.length) {
      try {
        const verdicts = await verifyVocabularyMeanings(inflected.map(candidate => ({
          id: candidate.id, lemma: merged[candidate.id].lemma, translation: merged[candidate.id].translation,
          partOfSpeech: merged[candidate.id].partOfSpeech, context: candidate.context
        })), language, nativeLanguageCode, { telemetry });
        for (const candidate of inflected) {
          if (verdicts.get(candidate.id)?.verdict !== "valid") merged[candidate.id].translation = "";
        }
      } catch {
        for (const candidate of inflected) merged[candidate.id].translation = "";
        console.warn("vocabulary_verification_unavailable");
      }
    }
    await translateMissingTranslations(merged, candidates, language, nativeLanguageCode, telemetry, canonicalRepairIds, new Set(knownVocabulary.map(entry => normalizeVocabularySpelling(entry.lemma))));
    // A plausible-looking gloss is not proof of a meaning. Check every proposal,
    // including unchanged lemmas and newly discovered senses, independently.
    const proposed = candidates.filter(candidate => merged[candidate.id]?.translation).map(candidate => ({
      id: candidate.id, lemma: merged[candidate.id].lemma, translation: merged[candidate.id].translation,
      partOfSpeech: merged[candidate.id].partOfSpeech, context: candidate.context
    }));
    try {
      const verdicts = await verifyVocabularyMeanings(proposed, language, nativeLanguageCode, { telemetry });
      for (const item of proposed) if (verdicts.get(item.id)?.verdict !== "valid") merged[item.id].translation = "";
    } catch {
      // Do not persist an unverified gloss when the reviewer is unavailable.
      for (const item of proposed) merged[item.id].translation = "";
      console.warn("vocabulary_verification_unavailable");
    }
    telemetry.count("missing_translation", candidates.filter(candidate => !merged[candidate.id]?.translation).length);
    return merged;
  } finally { if (!inherited) telemetry.finish(); }
}

async function runWithConcurrency<T>(limit: number, total: number, worker: (index: number) => Promise<T>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, total) }, async () => {
    while (next < total) {
      const index = next;
      next += 1;
      await worker(index);
    }
  });
  await Promise.all(runners);
}

async function analyzeVocabularyChunk(chunk: VocabularyCandidate[], language: string, knownVocabulary: KnownVocabularyEntry[] = [], nativeLanguageCode: NativeLanguageCode = "pt-BR", telemetry?: VocabularyTelemetry) {
  // Só os sentidos das palavras conhecidas presentes no chunk entram no
  // prompt, para mantê-lo pequeno mesmo com vocabulários grandes.
  const relevantKnown = knownVocabulary.filter((entry) =>
    chunk.some((candidate) =>
      candidate.normalized === entry.lemma || fallbackVocabularyLemma(candidate.normalized, language) === entry.lemma
    )
  );
  let content: string;
  try {
    const response = await createChatCompletion([
      {
        role: "system",
        content: `Analise vocabulário no idioma informado. Para cada item, se o lemma consta em 'Palavras conhecidas', compare o significado no contexto com os sentidos cadastrados: se for um significado diferente, responda sense_status=new_sense e traduza o NOVO significado; se for o mesmo, sense_status=known_sense. Responda somente JSON válido: array de {id, lemma, translation, part_of_speech, sense_status}. Preserve cada id exatamente. Preserve a ortografia correta e todos os acentos do lemma. Nunca use uma grafia incorreta como lemma. Agrupe flexões usando o mesmo lemma canônico de dicionário, traduza brevemente para ${pedagogicalLanguageName(nativeLanguageCode)} e informe a classe gramatical no idioma alvo. translation deve traduzir o lemma, na mesma forma gramatical de dicionário, nunca a flexão do texto original. Verbos no infinitivo exigem tradução no infinitivo: debo → lemma deber → translation dever, nunca devo; went → lemma go → translation ir, nunca fui. Use o contexto apenas para identificar o significado. O token entre <target> e </target> é a ocorrência específica a analisar; palavras iguais fora da marca podem ter sentidos diferentes. Quando houver senseRecords, responda matchedSenseId com um ID fornecido para known_sense ou null para new_sense. Compare significado e contexto mesmo com glosses em outras línguas; uma nova tradução não cria um sentido novo.`
      },
      {
        role: "user",
        content: `Idioma: ${language}\nPalavras conhecidas: ${JSON.stringify(relevantKnown)}\nItens: ${JSON.stringify(chunk.map((candidate) => ({ id: candidate.id, text: candidate.text, context: candidate.context })))}`
      }
    ], { temperature: 0, maxTokens: 2_000, operation: "vocabulary.selection", timeoutMs: 15_000, disableThinking: true });
    content = response.content;
  } catch {
    telemetry?.count("analysis_unavailable");
    console.error("vocabulary_analysis_unavailable");
    return {} as Record<string, VocabularyLinguisticData>;
  }
  try {
    const match = content.match(/\[[\s\S]*\]/);
    const parsed = JSON.parse(match?.[0] ?? "[]") as unknown;
    if (!Array.isArray(parsed)) throw new Error("Vocabulary analysis did not return a JSON array.");
    const result: Record<string, VocabularyLinguisticData> = {};
    const allowedIds = new Set(chunk.map((candidate) => candidate.id));
    for (const value of parsed) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      if (typeof item.id !== "string" || !allowedIds.has(item.id) || typeof item.lemma !== "string") continue;
      const lemma = normalizeVocabularySpelling(item.lemma);
      if (!lemma) continue;
      // sense_status ausente/malformado → comportamento legado (sem isNewSense).
      const knownEntry = relevantKnown.find(entry => entry.lemma === lemma);
      const validatedMatch = knownEntry?.senseRecords?.length ? validateSenseMatch(item, knownEntry.senseRecords) : null;
      const requiresIdentity = Boolean(knownEntry?.senseRecords?.length);
      const senseStatus = requiresIdentity ? (validatedMatch?.kind === "new" ? "new_sense" : "known_sense") : typeof item.sense_status === "string" ? item.sense_status.trim() : "";
      result[item.id] = {
        ...(validatedMatch?.kind === "known" ? { matchedSenseId: validatedMatch.senseId } : {}),
        lemma,
        translation: typeof item.translation === "string" ? item.translation.trim() : "",
        partOfSpeech: typeof item.part_of_speech === "string" ? item.part_of_speech.trim() : "",
        ...(senseStatus === "new_sense" ? { isNewSense: true } : senseStatus === "known_sense" ? { isNewSense: false } : {})
      };
    }
    return result;
  } catch {
    telemetry?.count("analysis_parse_failure");
    console.error("vocabulary_analysis_parse_failure");
    return {} as Record<string, VocabularyLinguisticData>;
  }
}

/**
 * Second chance for candidates whose chunked analysis came back without a
 * translation (timeout, truncated JSON, etc.). Small batches with a simpler
 * prompt keep the failure blast radius per-word instead of per-chunk. Words
 * that stay untranslated after this pass are handled by the caller (new words
 * are not persisted without a translation).
 */
async function translateMissingTranslations(
  analyses: Record<string, VocabularyLinguisticData>,
  candidates: VocabularyCandidate[],
  language: string,
  nativeLanguageCode: NativeLanguageCode = "pt-BR",
  telemetry: VocabularyTelemetry,
  canonicalRepairIds: ReadonlySet<string>,
  knownLemmas: ReadonlySet<string>
) {
  const missing = candidates.filter((candidate) => !analyses[candidate.id]?.translation);
  telemetry.count("canonical_repair", missing.filter(candidate => canonicalRepairIds.has(candidate.id)).length);
  // A down provider will not recover mid-loop, so stop after 2 consecutive
  // batch failures instead of spinning through every remaining batch.
  let consecutiveFailures = 0;
  for (let index = 0; index < missing.length; index += VOCABULARY_TRANSLATION_FALLBACK_CHUNK_SIZE) {
    const batch = missing.slice(index, index + VOCABULARY_TRANSLATION_FALLBACK_CHUNK_SIZE);
    let content: string;
    try {
      const response = await telemetry.measure("repair", batch.length, () => createChatCompletion([
        {
          role: "system",
          content: `Traduza o lemma de cada item para ${pedagogicalLanguageName(nativeLanguageCode)}, como entrada de dicionário. Preserve a forma gramatical do lemma: verbo no infinitivo deve ter tradução no infinitivo, substantivo singular deve ter tradução no singular. O contexto serve APENAS para desambiguar o significado; não traduza a forma conjugada presente na frase. Exemplos em português: deber → dever (não devo), go → ir (não fui), work → trabalhar (não trabalhei). Responda somente JSON válido: um array com objetos {id, translation}. Preserve cada id exatamente. Para itens com canonicalRepair=true, a análise anterior está ausente: use text e o token <target> no contexto para identificar o lemma canônico de dicionário e sua classe gramatical; devolva {id, lemma, translation, part_of_speech}. Não traduza a flexão como lemma. Exemplo: bought no contexto de compra → lemma buy, translation comprar, part_of_speech verb. found pode ser find (encontrar) ou found (fundar), conforme contexto. Para demais itens, preserve o lemma informado e devolva somente {id, translation}.`
        },
        { role: "user", content: `Idioma: ${language}\nItens: ${JSON.stringify(batch.map((candidate) => ({ id: candidate.id, lemma: analyses[candidate.id].lemma, context: candidate.context, ...(canonicalRepairIds.has(candidate.id) ? { text: candidate.text, canonicalRepair: true } : {}) })))}` }
      ], { temperature: 0, maxTokens: 800, operation: "vocabulary.repair", timeoutMs: 15_000, disableThinking: true }));
      content = response.content;
      consecutiveFailures = 0;
    } catch {
      consecutiveFailures += 1;
      telemetry.count("repair_unavailable");
      console.error("vocabulary_repair_unavailable");
      if (consecutiveFailures >= 2) {
        console.error("vocabulary_repair_aborted");
        break;
      }
      continue;
    }
    const allowedIds = new Set(batch.map((candidate) => candidate.id));
    for (const [id, proposal] of Object.entries(parseTranslationItems(content, allowedIds, telemetry))) {
      const analysis = analyses[id];
      if (!analysis || analysis.translation) continue;
      if (canonicalRepairIds.has(id)) {
        // A translation-only response cannot establish a missing canonical analysis.
        if (!proposal.lemma || !proposal.partOfSpeech || knownLemmas.has(proposal.lemma)) continue;
        Object.assign(analysis, proposal);
      } else analysis.translation = proposal.translation;
    }
  }
}

function parseTranslationItems(content: string, allowedIds: Set<string>, telemetry?: VocabularyTelemetry) {
  const result: Record<string, { translation: string; lemma?: string; partOfSpeech?: string }> = {};
  try {
    const match = content.match(/\[[\s\S]*\]/);
    const parsed = JSON.parse(match?.[0] ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return result;
    for (const value of parsed) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      if (typeof item.id !== "string" || !allowedIds.has(item.id)) continue;
      const translation = typeof item.translation === "string" ? item.translation.trim() : "";
      if (translation) result[item.id] = {
        translation,
        ...(typeof item.lemma === "string" && normalizeVocabularySpelling(item.lemma) ? { lemma: normalizeVocabularySpelling(item.lemma) } : {}),
        ...(typeof item.part_of_speech === "string" && item.part_of_speech.trim() ? { partOfSpeech: item.part_of_speech.trim() } : {})
      };
    }
  } catch {
    telemetry?.count("repair_parse_failure");
    console.error("vocabulary_repair_parse_failure");
  }
  return result;
}

function surfaceUseAt(occurrences: ReturnType<typeof extractVocabularyOccurrences>, context: NonNullable<Awaited<ReturnType<typeof getConversation>>>, boundary: "first" | "last") {
  const ids = new Set(occurrences.map(occurrence => occurrence.messageId));
  const times = context.messages.filter(message => ids.has(message.id)).map(message => message.fields.created_at).filter((value): value is string => Boolean(value)).sort();
  return (boundary === "first" ? times[0] : times.at(-1)) || context.conversation.fields.ended_at || context.conversation.fields.started_at;
}

function latestSurfaceUseAt(occurrences: ReturnType<typeof extractVocabularyOccurrences>, context: NonNullable<Awaited<ReturnType<typeof getConversation>>>) {
  return surfaceUseAt(occurrences, context, "last");
}
