import { describe, expect, it } from "vitest";
import { withoutChatEmoji, withoutMessageEmoji } from "../../lib/learning/chat-text";

describe("withoutChatEmoji", () => {
  it("remove emojis simples, compostos, bandeiras e keycaps sem perder o texto", () => {
    expect(withoutChatEmoji("Hello 😀 world 👩🏽‍💻! 🇧🇷 1️⃣ test"))
      .toBe("Hello world! test");
    expect(withoutChatEmoji("こんにちは😀元気ですか？")).toBe("こんにちは元気ですか？");
  });

  it("deixa a mensagem vazia se ela só tiver emojis", () => {
    expect(withoutChatEmoji(" 😀 👋 ")).toBe("");
  });

  it("limpa mensagens antigas sem alterar o registro original", () => {
    const original = { id: "old", fields: { text: "Hi 😀!", transcript_text: "Hi 😀!" } };
    const cleaned = withoutMessageEmoji(original);
    expect(cleaned.fields).toEqual({ text: "Hi!", transcript_text: "Hi!" });
    expect(original.fields.text).toBe("Hi 😀!");
  });
});
