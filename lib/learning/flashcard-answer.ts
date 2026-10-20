import { compareFlashcardAnswer } from "@talkito/contracts";
import type { AnswerMatch, Flashcard } from "./flashcard-contracts";

export { compareFlashcardAnswer, normalizeFlashcardAnswer } from "@talkito/contracts";

export function compareAnswerForCard(card: Flashcard, input: string): AnswerMatch {
  return compareFlashcardAnswer(input, card.expectedAnswer, card.acceptedAnswers);
}

export function isAutomaticCorrect(match: AnswerMatch): boolean {
  return match === "exact" || match === "acceptable";
}
