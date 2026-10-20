const emojiGrapheme = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u;

export function withoutChatEmoji(text: string): string {
  const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), ({ segment }) => segment);
  let removedEmoji = false;
  let cleaned = "";
  for (let index = 0; index < graphemes.length; index += 1) {
    const segment = graphemes[index];
    if (!emojiGrapheme.test(segment)) {
      cleaned += segment;
      continue;
    }
    removedEmoji = true;
    if (/^[!?.,;:]$/u.test(graphemes[index + 1] ?? "")) cleaned = cleaned.replace(/[ \t]+$/u, "");
  }
  return (removedEmoji ? cleaned.replace(/[ \t]{2,}/g, " ") : cleaned).trim();
}

export function withoutMessageEmoji<T extends { fields: { text: string; transcript_text?: string } }>(message: T): T {
  return {
    ...message,
    fields: {
      ...message.fields,
      text: withoutChatEmoji(message.fields.text),
      ...(message.fields.transcript_text !== undefined
        ? { transcript_text: withoutChatEmoji(message.fields.transcript_text) }
        : {})
    }
  };
}
