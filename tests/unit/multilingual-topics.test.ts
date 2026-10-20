import { describe, expect, it } from 'vitest';
import { topicFallbackText } from '@/lib/learning/topics';

describe('topic native fallbacks', () => {
  it.each([
    ['pt-BR', 'Conversa livre', 'Sugerido pela IA'],
    ['es', 'Conversación libre', 'Sugerido por la IA'],
    ['en', 'Free conversation', 'Suggested by AI'],
  ] as const)('keeps %s topic text in its native language', (native, title, reason) => {
    expect(topicFallbackText(native)).toMatchObject({ title });
    expect(topicFallbackText(native).reason).toContain(reason);
  });
});
