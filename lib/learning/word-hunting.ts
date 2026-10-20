import type { TeableClient, TeableRecord } from "@/lib/supabase/client";
import type { WordFields } from "./conversations";
import {
  detectHuntWordsInMessage,
  parseHuntWords,
  type NativeLanguageCode,
  type HuntWord,
} from "@talkito/contracts";

export { detectHuntWordsInMessage, parseHuntWords };
export type { HuntWord };

function parseVocabularyForms(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((form): form is string => typeof form === "string" && Boolean(form.trim()))
      : [];
  } catch {
    return [];
  }
}

export async function selectHuntWords(
  client: TeableClient,
  userId: string,
  profileId: string,
  options: {
    specificWordIds?: string[];
    count?: number;
    unusedOnly?: boolean;
    nativeLanguageCode?: NativeLanguageCode;
  } = {}
): Promise<HuntWord[]> {
  const targetCount = Math.max(0, Math.floor(options.count ?? 0));
  if (!options.specificWordIds?.length && targetCount === 0) return [];
  let words: TeableRecord<WordFields>[] = [];
  if (typeof client.listRecordsWhereAll === "function") {
    words = await client.listRecordsWhereAll<WordFields>("words", [
      { field: "user_id", value: userId },
      { field: "language_profile_id", value: profileId }
    ]);
  } else if (typeof client.listRecordsWhere === "function") {
    words = await client.listRecordsWhere<WordFields>("words", "user_id", userId);
  } else if (typeof client.listRecords === "function") {
    words = await client.listRecords<WordFields>("words");
  }

  if (!words.length) return [];

  if (options.specificWordIds && options.specificWordIds.length > 0) {
    const idSet = new Set(options.specificWordIds);
    const chosen = words.filter((w) => idSet.has(w.id));
    if (chosen.length > 0) {
      return presentHuntWords(chosen, userId, profileId, options.nativeLanguageCode);
    }
  }

  const valid = words.filter((word) => isHuntWordEligible(word.fields, options.unusedOnly === true));

  if (!valid.length) return [];

  const now = Date.now();
  const sorted = [...valid].sort((a, b) => {
    const scoreA = priorityScore(a.fields, now);
    const scoreB = priorityScore(b.fields, now);
    return scoreB - scoreA;
  });

  return presentHuntWords(sorted.slice(0, targetCount), userId, profileId, options.nativeLanguageCode);
}

async function presentHuntWords(words: TeableRecord<WordFields>[], userId: string, profileId: string, nativeLanguageCode?: NativeLanguageCode): Promise<HuntWord[]> {
  if (!nativeLanguageCode || words.every(word => (word.fields.translation_locale ?? 'pt-BR') === nativeLanguageCode)) return words.map(toHuntWord);
  const { listSensesByWordIds } = await import('./word-senses');
  const { projectSensesForNativeLanguage } = await import('./sense-localizations');
  const sensesByWord = await listSensesByWordIds(words.map(word => word.id));
  const localized = await projectSensesForNativeLanguage({ userId, profileId, words, sensesByWord, nativeLanguageCode });
  return words.map(word => {
    const senses = localized.get(word.id) ?? [];
    const primary = senses.find(sense => sense.fields.is_primary) ?? senses[0];
    return { ...toHuntWord(word), translation: primary?.fields.translation ?? word.fields.translation ?? '' };
  });
}

export function isHuntWordEligible(fields: { lemma?: string; review_state?: string; total_uses?: number }, unusedOnly = false) {
  const lemma = (fields.lemma || "").trim();
  if (!lemma || fields.review_state === "suspended") return false;
  return !unusedOnly || Number(fields.total_uses ?? 0) === 0;
}

function priorityScore(fields: WordFields, now: number): number {
  if (fields.review_state === "learning") return 100;
  if (fields.review_state === "difficult") return 80;
  if (fields.review_due_at) {
    const dueTime = new Date(fields.review_due_at).getTime();
    if (!Number.isNaN(dueTime) && dueTime <= now + 48 * 3600 * 1000) return 60;
  }
  return 10;
}

function toHuntWord(record: TeableRecord<WordFields>): HuntWord {
  const forms = parseVocabularyForms(record.fields.forms_json);
  const lemma = (record.fields.lemma || "").trim();
  const formsWithoutLemma = forms.filter((f) => f.toLowerCase() !== lemma.toLowerCase());
  return {
    wordId: record.id,
    lemma,
    translation: record.fields.translation || "",
    forms: formsWithoutLemma
  };
}
