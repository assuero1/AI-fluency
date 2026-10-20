import { expect, it, vi } from 'vitest';
import type { Flashcard } from '@/lib/learning/flashcard-contracts';
const mocks = vi.hoisted(() => ({ ai: vi.fn(), verify: vi.fn() }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: mocks.ai }));
vi.mock('@/lib/learning/meaning-verification', () => ({ verifyVocabularyMeanings: mocks.verify }));
import { addContextualSenseAliases } from '@/lib/learning/flashcard-sense-aliases';
const card = (): Flashcard => ({ id: 'bank', targetWordId: 'word', targetSenseId: 'river', sessionId: '', supportingWordIds: [], type: 'target_to_native', prompt: 'bank', sentence: 'We walked along the bank of the river.', expectedAnswer: 'margem', translation: 'margem', acceptedAnswers: [], difficulty: 1 });
it('freezes only verified contextual equivalents, rejecting a different meaning', async () => {
  mocks.ai.mockResolvedValue({ content: JSON.stringify([{ id: 'bank', aliases: ['beira', 'banco financeiro'] }]) });
  mocks.verify.mockImplementation(async (items: Array<{ id: string; translation: string }>) => new Map(items.map(item => [item.id, { verdict: item.translation === 'beira' ? 'valid' : 'invalid' }])));
  const target = card();
  await addContextualSenseAliases([target], 'en', 'pt-BR');
  expect(target.acceptedAnswers).toEqual(['beira']);
  expect(mocks.verify.mock.calls[0][0][0].context).toContain('Requested meaning: margem');
});
it('does not modify frozen legacy or context-free cards', async () => {
  const legacy = { ...card(), targetSenseId: undefined };
  mocks.ai.mockClear();
  await addContextualSenseAliases([legacy, { ...card(), sentence: undefined }], 'en', 'pt-BR');
  expect(mocks.ai).not.toHaveBeenCalled();
  expect(legacy.acceptedAnswers).toEqual([]);
});
it('does not accept aliases if independent validation is unavailable', async () => {
  mocks.ai.mockResolvedValue({ content: JSON.stringify([{ id: 'bank', aliases: ['beira'] }]) });
  mocks.verify.mockRejectedValue(new Error('unavailable'));
  const target = card();
  await addContextualSenseAliases([target], 'en', 'pt-BR');
  expect(target.acceptedAnswers).toEqual([]);
});
