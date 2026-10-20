import { describe, expect, it } from "vitest";
import { createClientRequestId, detectHuntWords, normalizeChatMessage, parseHuntWords, resolvePendingChatRequest } from "../../mobile/src/features/chat/contract";
import { hiddenTranscriptLabel, resolveChatPreferences } from '../../mobile/src/features/chat/ChatPreferences';
import { createSpeechResultGate, invalidateSpeechRecognitionResults } from '../../mobile/src/speech/speech-result-gate';
import { createSpeechRecognitionLifecycle } from '../../mobile/src/speech/speech-recognition-lifecycle';

describe("mobile chat contract", () => {
  it('gives native speech events to only the latest dictation field', () => {
    const previous = createSpeechResultGate();
    const current = createSpeechResultGate();
    previous.begin();
    current.begin();
    expect(previous.acceptsResult()).toBe(false);
    expect(current.acceptsResult()).toBe(true);
    previous.invalidate();
    expect(current.acceptsResult()).toBe(true);
  });
  it('rejects late dictation results after sending while allowing the next dictation', async () => {
    const gate = createSpeechResultGate();
    let composer = '';
    const transcript = (text: string) => { if (gate.acceptsResult()) composer = text; };
    gate.begin();
    transcript('Hola');
    expect(composer).toBe('Hola');
    composer = '';
    invalidateSpeechRecognitionResults();
    const lifecycle = createSpeechRecognitionLifecycle(async () => { transcript('Hola final'); });
    await lifecycle.stop(() => transcript('Hola atrasado'));
    expect(composer).toBe('');
    composer = 'Nueva frase';
    transcript('Hola otra vez');
    expect(composer).toBe('Nueva frase');
    gate.begin();
    transcript('Buenos días');
    expect(composer).toBe('Buenos días');
  });
  it("normalizes composer text before sending", () => {
    expect(normalizeChatMessage("  Hello there  ")).toBe("Hello there");
    expect(normalizeChatMessage("   ")).toBe("");
  });

  it("creates backend-compatible idempotency identifiers", () => {
    const first = createClientRequestId(123, "abc12345");
    const second = createClientRequestId(124, "def67890");
    expect(first).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/);
    expect(second).not.toBe(first);
  });

  it("reuses the idempotency identifier when the same failed message is retried", () => {
    const pending = { text: "Hello there", clientRequestId: "message-existing" };
    expect(resolvePendingChatRequest("Hello there", pending, () => "message-new")).toBe(pending);
    expect(resolvePendingChatRequest("Different message", pending, () => "message-new")).toEqual({
      text: "Different message",
      clientRequestId: "message-new",
    });
  });

  it("restores and detects hunt words without matching inside larger words", () => {
    const words = parseHuntWords(JSON.stringify([{ wordId: "w1", lemma: "give up", translation: "desistir", forms: ["giving up"] }]));
    expect(detectHuntWords("I am not giving up!", words).map((word) => word.wordId)).toEqual(["w1"]);
    expect(detectHuntWords("This is a giveaway", words)).toEqual([]);
    expect(parseHuntWords("invalid")).toEqual([]);
  });

  it('applies audio and transcript preferences with safe defaults', () => {
    expect(resolveChatPreferences(null)).toEqual({ audioEnabled: true, transcriptEnabled: true });
    expect(resolveChatPreferences({ audio_enabled: false, transcript_enabled: false })).toEqual({ audioEnabled: false, transcriptEnabled: false });
  });

  it('keeps accessible descriptions when transcripts are hidden', () => {
    expect(hiddenTranscriptLabel('assistant', true)).toBe('Resposta da IA disponível em áudio.');
    expect(hiddenTranscriptLabel('assistant', false)).toBe('Resposta da IA recebida.');
    expect(hiddenTranscriptLabel('user', false)).toBe('Mensagem enviada por você.');
  });
});
