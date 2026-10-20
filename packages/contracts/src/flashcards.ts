export type FlashcardType = 'target_to_native' | 'native_to_target' | 'cloze' | 'listening';
export type AnswerMatch = 'exact' | 'acceptable' | 'minor_error' | 'incorrect' | 'unknown';
export type RecallRating = 'forgot' | 'hard' | 'good' | 'easy';
export type FlashcardDifficulty = 'hard' | 'easy';
export type QueueItem = { cardId: string; presentationNumber: number; dueAfterIndex: number };
export type FlashcardQueueCard = { id: string; type: FlashcardType };
export type FlashcardQueueAttempt = { cardId: string; presentationNumber: number; rating: RecallRating };

const peripheralPunctuation = /^[\s.,;:!?¿¡()[\]{}"“”«»…\-~。、！？।॥]+|[\s.,;:!?¿¡()[\]{}"“”«»…\-~。、！？।॥]+$/gu;
const apostrophes = /[’‘`´]/g;
const articles = new Set(['a', 'an', 'the', 'o', 'os', 'as', 'um', 'uma', 'unos', 'unas', 'el', 'la', 'los', 'las', 'un', 'una']);

export function normalizeFlashcardAnswer(value: string): string {
  return value
    .normalize('NFC')
    .replace(apostrophes, "'")
    .trim()
    .toLocaleLowerCase()
    .replace(peripheralPunctuation, '')
    .replace(/\s+/g, ' ');
}

export function compareFlashcardAnswer(input: string, expected: string, acceptedAnswers: string[] = []): AnswerMatch {
  const normalizedInput = normalizeFlashcardAnswer(input);
  const normalizedExpected = normalizeFlashcardAnswer(expected);
  if (!normalizedInput) return 'incorrect';
  if (normalizedInput === normalizedExpected) return 'exact';
  if (acceptedAnswers.some((answer) => normalizeFlashcardAnswer(answer) === normalizedInput)) return 'acceptable';
  if (stripDiacritics(normalizedInput) === stripDiacritics(normalizedExpected)) return 'minor_error';
  if (withoutLeadingArticle(normalizedInput) === withoutLeadingArticle(normalizedExpected)) return 'minor_error';
  if (normalizedInput.includes(' ') || normalizedExpected.includes(' ')) return 'unknown';
  return 'incorrect';
}

function stripDiacritics(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').normalize('NFC');
}

function withoutLeadingArticle(value: string) {
  const words = value.split(' ');
  return articles.has(words[0]) ? words.slice(1).join(' ') : value;
}

export function createFlashcardQueue(cards: { id: string }[]): QueueItem[] {
  return cards.map((card) => ({ cardId: card.id, presentationNumber: 1, dueAfterIndex: 0 }));
}

export function inferRecallRating(input: { match: AnswerMatch; forgot: boolean; responseTimeMs: number; cardType: FlashcardType }): RecallRating {
  if (input.forgot || input.match === 'incorrect') return 'forgot';
  if (input.match === 'minor_error' || input.match === 'unknown') return 'hard';
  const fastThreshold = input.cardType === 'cloze' ? 10_000 : 6_000;
  return input.responseTimeMs > 0 && input.responseTimeMs <= fastThreshold ? 'easy' : 'good';
}

export function resolveBinaryRating(input: { remembered: boolean; match: AnswerMatch; forgot: boolean; responseTimeMs: number; cardType: FlashcardType }): RecallRating {
  if (!input.remembered) return 'forgot';
  if (input.forgot || input.match === 'incorrect') return 'hard';
  return inferRecallRating(input);
}

export function resolveDifficultyRating(input: { difficulty: FlashcardDifficulty; match: AnswerMatch; forgot: boolean; responseTimeMs: number; cardType: FlashcardType }): RecallRating {
  if (input.forgot || input.match === 'incorrect' || input.match === 'unknown') return 'forgot';
  if (input.difficulty === 'hard') return 'hard';
  return inferRecallRating(input);
}

export function advanceFlashcardQueue(queue: QueueItem[], current: QueueItem, rating: RecallRating, completedPresentationCount: number): QueueItem[] {
  const remaining = queue.filter(
    (item) => item.cardId !== current.cardId || item.presentationNumber !== current.presentationNumber,
  );
  if ((rating === 'forgot' || rating === 'hard') && current.presentationNumber < 3) {
    remaining.push({
      cardId: current.cardId,
      presentationNumber: current.presentationNumber + 1,
      dueAfterIndex: completedPresentationCount + (rating === 'forgot' ? 3 : 5),
    });
  }
  return remaining;
}

export function selectNextQueueItem(queue: QueueItem[], completedPresentationCount: number): QueueItem | null {
  if (!queue.length) return null;
  const eligible = queue.filter((item) => item.dueAfterIndex <= completedPresentationCount);
  return eligible.sort((left, right) => right.dueAfterIndex - left.dueAfterIndex)[0]
    ?? [...queue].sort((left, right) => left.dueAfterIndex - right.dueAfterIndex || left.presentationNumber - right.presentationNumber)[0];
}

export function isRatingCorrect(rating: RecallRating): boolean {
  return rating === 'good' || rating === 'easy';
}

export function rebuildFlashcardQueue<T extends { id: string }>(cards: T[], attempts: FlashcardQueueAttempt[]) {
  let queue = createFlashcardQueue(cards);
  for (const [index, attempt] of attempts.entries()) {
    const expected = selectNextQueueItem(queue, index);
    if (!expected || expected.cardId !== attempt.cardId || expected.presentationNumber !== attempt.presentationNumber) {
      throw new Error('O histórico da fila não corresponde às apresentações persistidas.');
    }
    queue = advanceFlashcardQueue(queue, expected, attempt.rating, index + 1);
  }
  return { queue, currentItem: selectNextQueueItem(queue, attempts.length) };
}
