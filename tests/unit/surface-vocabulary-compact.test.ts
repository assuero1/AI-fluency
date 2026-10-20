import { beforeEach, expect, it, vi } from 'vitest';
import type { VocabularyCandidate } from '@talkito/contracts';
const ai = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: ai }));
vi.mock('@/lib/learning/meaning-verification-store', () => ({ readMeaningVerdicts: async () => [], writeMeaningVerdicts: async () => {} }));
import { analyzeSurfaceVocabulary } from '@/lib/learning/surface-vocabulary';
const occurrence = (text: string, prefix: string): VocabularyCandidate => ({ id: `occ:["message-${prefix}","user","${text}",1]`,
  messageId: `message-${prefix}`, text, normalized: text, source: 'user', context: `${prefix}: <target>${text}</target>`,
  occurrenceCount: 1, correctOccurrenceCount: 1, incorrectOccurrenceCount: 0, eligible: true });
beforeEach(() => {
  ai.mockReset();
  ai.mockImplementation(async (messages, options) => {
    const { items } = JSON.parse(messages[1].content);
    return { content: JSON.stringify({ items: items.map((item: { id: string; spelling?: string; lemma?: string; translation?: string }) =>
      options.operation === 'vocabulary.selection'
        ? { id: item.id, translation: `translation ${item.spelling}`, part_of_speech: 'noun', sense_status: 'new_sense', matchedSenseId: null }
        : { ...item, verdict: 'valid', spellingVerdict: 'valid', reason: 'verified' }) }) };
  });
});
it('uses two bounded batches instead of four for sixteen short entries, preserving independent verification and original occurrence IDs', async () => {
  const items = Array.from({ length: 16 }, (_, index) => occurrence(`token${index}`, 'compact-batches'));
  const result = await analyzeSurfaceVocabulary(items, 'en', [], 'pt-BR', { compact: true });
  expect(Object.keys(result)).toEqual(expect.arrayContaining(items.map(item => item.id)));
  expect(ai.mock.calls.filter(call => call[1].operation === 'vocabulary.selection')).toHaveLength(2);
  expect(ai.mock.calls.filter(call => call[1].operation === 'vocabulary.verify')).toHaveLength(2);
  for (const [messages] of ai.mock.calls) {
    const { items } = JSON.parse(messages[1].content);
    expect(items.every((row: { id: string }) => /^i\d+$/.test(row.id))).toBe(true);
  }
  ai.mockClear();
  expect(await analyzeSurfaceVocabulary(items, 'en', [], 'pt-BR', { compact: true })).toEqual(result);
  expect(ai).not.toHaveBeenCalled();
});
it.each(['en', 'es', 'fr', 'it', 'ja', 'zh', 'hi'])('preserves exact Unicode spelling and full context for %s', async language => {
  const item = occurrence('café漢字हिन्दी', `compact-unicode-${language}`);
  const result = await analyzeSurfaceVocabulary([item], language, [], 'pt-BR', { compact: true });
  expect(result[item.id].lemma).toBe(item.text);
  const input = JSON.parse(ai.mock.calls[0][0][1].content).items[0];
  expect(input.context).toBe(item.context);
  expect(input.spelling).toBe(item.text);
});
it('does not allow an explicitly rejected spelling through the compact pipeline', async () => {
  const original = ai.getMockImplementation()!;
  ai.mockImplementation(async (messages, options) => {
    if (options.operation === 'vocabulary.selection') return original(messages, options);
    const { items } = JSON.parse(messages[1].content);
    return { content: JSON.stringify({ items: items.map((item: object) => ({ ...item, verdict: 'valid', spellingVerdict: 'invalid' })) }) };
  });
  const item = occurrence('corazon', 'compact-invalid-spelling');
  expect((await analyzeSurfaceVocabulary([item], 'es', [], 'pt-BR', { compact: true }))[item.id]).toMatchObject({ translation: '', uncertain: true });
  expect(ai.mock.calls.filter(call => call[1].operation === 'vocabulary.verify.recheck')).toHaveLength(0);
});
it('fails closed when the analyzer returns duplicate transport IDs', async () => {
  ai.mockResolvedValue({ content: JSON.stringify({ items: [{ id: 'i0' }, { id: 'i0' }] }) });
  await expect(analyzeSurfaceVocabulary([occurrence('book', 'compact-duplicate')], 'en', [], 'pt-BR', { compact: true })).rejects.toMatchObject({ status: 503 });
});

it('reuses a pending hybrid result beyond two minutes and only retries it on explicit request', async () => {
  const original = ai.getMockImplementation()!;
  ai.mockImplementation(async (messages, options) => {
    if (options.operation === 'vocabulary.selection') return original(messages, options);
    const { items } = JSON.parse(messages[1].content);
    return { content: JSON.stringify({ items: items.map((item: object) => ({ ...item, verdict: 'invalid', spellingVerdict: 'invalid' })) }) };
  });
  const item = occurrence('corazon', 'compact-pending-reload');
  const first = await analyzeSurfaceVocabulary([item], 'es', [], 'pt-BR', { compact: true });
  expect(first[item.id]).toMatchObject({ translation: '', uncertain: true });
  ai.mockClear();
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 180_000);
  try {
    expect(await analyzeSurfaceVocabulary([item], 'es', [], 'pt-BR', { compact: true })).toEqual(first);
    expect(ai).not.toHaveBeenCalled();
    await analyzeSurfaceVocabulary([item], 'es', [], 'pt-BR', { compact: true, retryUnresolved: true });
    expect(ai).toHaveBeenCalledTimes(2);
  } finally { now.mockRestore(); }
});
