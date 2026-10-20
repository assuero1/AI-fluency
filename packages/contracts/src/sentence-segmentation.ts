const ABBREVIATIONS = /\b(?:mr|mrs|ms|dr|prof|sr|sra|srta|dra|rev|gen|col|capt|lt|sgt|dept|univ|est|approx|appr|apt|min|sec|hr|no|vol|vs|etc|e\.g|i\.e)\./gi;
const INITIALS = /\b[A-Z]\./g;
const DECIMALS = /\d+\.\d+/g;
const PLACEHOLDER = '\uE000';
export const MAX_SENTENCE_SPLIT_LENGTH = 180;

function protectTokens(text: string): string {
  return text
    .replace(DECIMALS, (match) => match.replace(/\./g, PLACEHOLDER))
    .replace(ABBREVIATIONS, (match) => match.replace(/\./g, PLACEHOLDER))
    .replace(INITIALS, (match) => match.replace(/\./g, PLACEHOLDER));
}

function unprotectTokens(text: string): string { return text.replaceAll(PLACEHOLDER, '.'); }

function splitLongSentence(sentence: string, maxLength: number): string[] {
  if (sentence.length <= maxLength) return [sentence];
  for (const delimiter of ['; ', ': ', ' — ', ' – ', ', ']) {
    if (!sentence.includes(delimiter)) continue;
    const chunks: string[] = [];
    let current = '';
    const parts = sentence.split(delimiter);
    for (let index = 0; index < parts.length; index += 1) {
      const item = parts[index].trim();
      if (!item) continue;
      const clause = index < parts.length - 1 ? item + delimiter.trimEnd() : item;
      if (!current) current = clause;
      else if (current.length + clause.length + 1 <= maxLength) current += ` ${clause}`;
      else { chunks.push(current.trim()); current = clause; }
    }
    if (current) chunks.push(current.trim());
    if (chunks.length > 1) return chunks;
  }
  const chunks: string[] = [];
  let current = '';
  for (const word of sentence.split(' ')) {
    if (!current) current = word;
    else if (current.length + word.length + 1 <= maxLength) current += ` ${word}`;
    else { chunks.push(current); current = word; }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [sentence];
}

export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const protectedText = protectTokens(normalized);
  const matches = protectedText.match(/[^.!?…~。！？।]+[.!?…~。！？।]+["'”’)\]」』]*|[^.!?…~。！？।]+$/g);
  return (matches ?? [protectedText])
    .map((sentence) => unprotectTokens(sentence).trim())
    .filter(Boolean)
    .flatMap((sentence) => splitLongSentence(sentence, MAX_SENTENCE_SPLIT_LENGTH));
}
