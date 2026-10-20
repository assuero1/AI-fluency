import { splitIntoSentences } from './sentence-segmentation';

export const MAX_CAPTIONED_SEGMENT_LENGTH = 1200;
export type WordTimestamp = { word: string; start_time: number; end_time: number };
export type CaptionedSpeech = { audioUrl: string; words: WordTimestamp[] };
export type SpeechRequest = { text: string; languageCode: string; signal?: AbortSignal };
export type CaptionToken = { text: string; isWord: boolean; spaceAfter: string };
export type AlignedToken = { text: string; spaceAfter: string; start?: number; end?: number };

const TOKEN_RE = /[\p{L}\p{N}]+(?:['’\-–][\p{L}\p{N}]+)*|[^\p{L}\p{N}\s]/gu;

export function tokenizeForCaptions(text: string): CaptionToken[] {
  const matches = [...text.matchAll(TOKEN_RE)];
  return matches.map((match, index) => {
    const end = match.index + match[0].length;
    const nextStart = index + 1 < matches.length ? matches[index + 1].index : text.length;
    return { text: match[0], isWord: /[\p{L}\p{N}]/u.test(match[0]), spaceAfter: text.slice(end, nextStart) };
  });
}

function normalizeForMatch(value: string) { return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }

export function alignWords(tokens: CaptionToken[], words: WordTimestamp[]): AlignedToken[] {
  const aligned = tokens.map((token) => ({ text: token.text, spaceAfter: token.spaceAfter } as AlignedToken));
  let wordIndex = 0;
  let tokenIndex = 0;
  while (wordIndex < words.length && tokenIndex < tokens.length) {
    const target = normalizeForMatch(words[wordIndex].word);
    let groupLength = -1;
    if (!target) {
      if (tokens[tokenIndex]?.text === words[wordIndex].word) groupLength = 0;
    } else {
      for (let size = 0; size < 4 && tokenIndex + size < tokens.length; size += 1) {
        const group = tokens.slice(tokenIndex, tokenIndex + size + 1).map((token) => token.text).join('');
        if (normalizeForMatch(group) === target) { groupLength = size; break; }
      }
    }
    if (groupLength === -1) { wordIndex += 1; continue; }
    for (let offset = 0; offset <= groupLength; offset += 1) {
      aligned[tokenIndex + offset].start = words[wordIndex].start_time;
      aligned[tokenIndex + offset].end = words[wordIndex].end_time;
    }
    tokenIndex += groupLength + 1;
    wordIndex += 1;
  }
  return aligned;
}

export function timedIndices(aligned: AlignedToken[]): number[] {
  return aligned.flatMap((token, index) => typeof token.start === 'number' && typeof token.end === 'number' ? [index] : []);
}

export function hasUsableAlignment(aligned: AlignedToken[], duration = Infinity): boolean {
  const words = aligned.filter((token) => /[\p{L}\p{N}]/u.test(token.text));
  if (!words.length) return false;
  let previousEnd = 0;
  let covered = 0;
  for (const token of words) {
    if (token.start === undefined && token.end === undefined) continue;
    if (!Number.isFinite(token.start) || !Number.isFinite(token.end)) return false;
    const start = token.start as number;
    const end = token.end as number;
    if (start < 0 || end <= start || (Number.isFinite(duration) && end > duration + 0.05) || end < previousEnd) return false;
    previousEnd = end;
    covered += 1;
  }
  return covered / words.length >= 0.8;
}

export function wordIndexAtTime(words: WordTimestamp[], time: number): number {
  if (!words.length) return -1;
  if (time <= words[0].start_time) return 0;
  const last = words.length - 1;
  if (time >= words[last].end_time) return last;
  let low = 0;
  let high = last;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (time < words[middle].start_time) high = middle - 1;
    else if (time >= words[middle].end_time) low = middle + 1;
    else return middle;
  }
  return high;
}

export function clampWordIndex(words: WordTimestamp[], index: number): number {
  return words.length ? Math.min(Math.max(index, 0), words.length - 1) : -1;
}

export function skipWordIndex(words: WordTimestamp[], index: number, delta: number, step = 5): number {
  if (!words.length) return -1;
  return clampWordIndex(words, (index < 0 ? 0 : Math.min(index, words.length - 1)) + delta * step);
}

export function activeIndexAtTime(aligned: AlignedToken[], time: number): number {
  const timed = timedIndices(aligned);
  if (!timed.length) return -1;
  const first = timed[0];
  const last = timed[timed.length - 1];
  if (time <= (aligned[first].start as number)) return first;
  if (time >= (aligned[last].end as number)) return last;
  let low = 0;
  let high = timed.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const index = timed[middle];
    if (time < (aligned[index].start as number)) high = middle - 1;
    else if (time >= (aligned[index].end as number)) low = middle + 1;
    else return index;
  }
  return timed[high];
}

export function skipAlignedIndex(aligned: AlignedToken[], fromIndex: number, delta: number, step = 5): number {
  const timed = timedIndices(aligned);
  if (!timed.length) return -1;
  let position = timed.indexOf(fromIndex);
  if (position === -1) {
    position = timed.findIndex((index) => index >= fromIndex);
    if (position === -1) position = timed.length - 1;
  }
  return timed[Math.min(Math.max(position + delta * step, 0), timed.length - 1)];
}

export function segmentMessage(text: string, maxLength = MAX_CAPTIONED_SEGMENT_LENGTH): string[] {
  const sentences = splitIntoSentences(text);
  const segments: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxLength) {
      if (current) segments.push(current);
      segments.push(sentence);
      current = '';
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxLength) current = candidate;
    else { segments.push(current); current = sentence; }
  }
  if (current) segments.push(current);
  return segments;
}
