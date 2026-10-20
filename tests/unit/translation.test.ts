import { beforeEach, describe, expect, it, vi } from "vitest";

const createChatCompletion = vi.fn();

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));

const { translateToPortuguese } = await import("../../lib/learning/translation");

beforeEach(() => {
  createChatCompletion.mockReset();
});

describe("translateToPortuguese", () => {
  it("disables model reasoning and reserves enough output for a concise translation", async () => {
    createChatCompletion.mockResolvedValue({ content: "Vamos praticar.", tokensUsed: 4 });

    await expect(translateToPortuguese("Let's practice.", "en")).resolves.toMatchObject({ translation: "Vamos praticar." });

    expect(createChatCompletion).toHaveBeenCalledTimes(1);
    const options = createChatCompletion.mock.calls[0][1];
    expect(options).toMatchObject({ temperature: 0, disableThinking: true });
    expect(options.maxTokens).toBeGreaterThanOrEqual(120);
  });
});

describe('multilingual translations', () => {
  it('partitions cache by destination and retains provider options', async () => {
    const { translateText } = await import('../../lib/learning/translation');
    createChatCompletion.mockResolvedValueOnce({ content: 'El banco.', tokensUsed: 4 }).mockResolvedValueOnce({ content: 'The bank.', tokensUsed: 4 });
    expect(await translateText('La banque.', 'fr', 'es')).toMatchObject({ translation: 'El banco.', cached: false });
    expect(await translateText('La banque.', 'fr', 'en')).toMatchObject({ translation: 'The bank.', cached: false });
    expect(await translateText('La banque.', 'fr', 'es')).toMatchObject({ translation: 'El banco.', cached: true });
    expect(createChatCompletion.mock.calls[0][0][0].content).toContain('espanhol');
    expect(createChatCompletion.mock.calls[1][0][0].content).toContain('inglês');
    expect(createChatCompletion.mock.calls[1][1]).toMatchObject({ temperature: 0, disableThinking: true });
  });
});
