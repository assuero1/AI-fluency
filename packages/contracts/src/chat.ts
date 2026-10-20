export type HuntWord = {
  wordId: string;
  lemma: string;
  translation: string;
  forms: string[];
};

export function parseHuntWords(raw: unknown): HuntWord[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      return parseHuntWords(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): HuntWord[] => {
    if (!item || typeof item !== 'object' || !('wordId' in item) || typeof item.wordId !== 'string' || !('lemma' in item) || typeof item.lemma !== 'string') return [];
    const translation = 'translation' in item && typeof item.translation === 'string' ? item.translation : '';
    const forms = 'forms' in item && Array.isArray(item.forms)
      ? item.forms.filter((form: unknown): form is string => typeof form === 'string')
      : [];
    return [{ wordId: item.wordId, lemma: item.lemma, translation, forms }];
  });
}

export function detectHuntWords(text: string, words: HuntWord[]): HuntWord[] {
  const normalized = text.toLocaleLowerCase().normalize('NFC');
  if (!normalized.trim()) return [];
  return words.filter((word) => [word.lemma, ...word.forms].some((form) => {
    const clean = form.trim().toLocaleLowerCase().normalize('NFC');
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}([^\\p{L}\\p{N}_]|$)`, 'iu').test(normalized);
  }));
}

export const detectHuntWordsInMessage = detectHuntWords;

export function computeActiveElapsedSeconds(startedAt: string, pausedMs = 0, now: number = Date.now()) {
  const startedMs = new Date(startedAt).getTime();
  if (Number.isNaN(startedMs)) return 0;
  return Math.max(0, Math.floor((now - startedMs - Math.max(0, pausedMs)) / 1000));
}

export function clampPausedMs(pausedMs: unknown, startedAt: string, now: number = Date.now()) {
  const startedMs = new Date(startedAt).getTime();
  const elapsedMs = Number.isNaN(startedMs) ? 0 : Math.max(0, now - startedMs);
  const value = typeof pausedMs === 'number' && Number.isFinite(pausedMs) ? pausedMs : 0;
  return Math.min(Math.max(0, Math.round(value)), elapsedMs);
}
