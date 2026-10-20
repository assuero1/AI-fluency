import { describe, expect, it, vi } from "vitest";
import { buildDeck } from "../../lib/learning/flashcards";

const { createChatCompletion } = vi.hoisted(() => ({ createChatCompletion: vi.fn() }));
vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));

// Reset at the start of each test (not in beforeEach): without it the
// toHaveBeenCalledTimes counts accumulate between tests, and in beforeEach
// vitest 4.1 misreports the caught rejection as an unhandled error.

describe("flashcard generation fallback", () => {
  it("keeps a deterministic target_to_native deck available when AI generation fails", async () => {
    createChatCompletion.mockReset();
    createChatCompletion.mockRejectedValue(new Error("AI unavailable"));
    const words = Array.from({ length: 5 }, (_, index) => ({ id: `word-${index}`, fields: { display_text: `word${index}`, lemma: `word${index}`, translation: `palavra${index}` } })) as never;
    const deck = await buildDeck(words, "English", "B1", "fallback-seed", Array.from({ length: 5 }, () => "target_to_native" as const));
    expect(deck.cards).toHaveLength(5);
    expect(deck.adapted).toBe(false);
    expect(deck.cards.every((card) => card.type === "target_to_native")).toBe(true);
    expect(deck.cards.every((card) => card.prompt === `word${card.targetWordId.replace("word-", "")}`)).toBe(true);
    expect(deck.cards.every((card) => card.expectedAnswer === `palavra${card.targetWordId.replace("word-", "")}`)).toBe(true);
    expect(deck.cards.every((card) => card.generationSource !== "ai")).toBe(true);
    expect(createChatCompletion).not.toHaveBeenCalled();
  });

  it("retries the phrase generation once and recovers cloze cards", async () => {
    createChatCompletion.mockReset();
    createChatCompletion
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ content: JSON.stringify({ phrases: [{ text: "yo fui ayer", translation: "eu fui ontem", word_ids: ["word-0"] }] }) });
    const words = [{ id: "word-0", fields: { display_text: "fui", lemma: "fui", translation: "fui" } }] as never;
    const deck = await buildDeck(words, "Espanhol", "B1", "retry-seed", ["cloze"]);
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    expect(deck.cards[0].type).toBe("cloze");
  }, 15_000);

  it("gives up after one retry and keeps the deterministic fallback", async () => {
    createChatCompletion.mockReset();
    createChatCompletion.mockRejectedValue(new Error("AI unavailable"));
    const words = [{ id: "word-0", fields: { display_text: "fui", lemma: "fui", translation: "fui" } }] as never;
    const deck = await buildDeck(words, "Espanhol", "B1", "retry-seed", ["cloze"]);
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    expect(deck.cards[0].type).not.toBe("cloze");
    expect(deck.adapted).toBe(true);
  }, 15_000);

  it("falls back after the AI deadline without waiting for a second slow request", async () => {
    createChatCompletion.mockReset();
    createChatCompletion.mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers();
    try {
      const words = [{ id: "word-0", fields: { display_text: "fui", lemma: "fui", translation: "fui" } }] as never;
      const pending = buildDeck(words, "Espanhol", "B1", "slow-seed", ["cloze"]);
      await vi.advanceTimersByTimeAsync(5_000);
      const deck = await pending;
      expect(createChatCompletion).toHaveBeenCalledTimes(1);
      expect(deck.cards).toHaveLength(1);
      expect(deck.adapted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
