import { beforeEach, describe, expect, it, vi } from 'vitest';
const { ai, verify } = vi.hoisted(() => ({ ai: vi.fn(), verify: vi.fn() }));
vi.mock('../../lib/ai/client', () => ({ createChatCompletion: ai }));
vi.mock('../../lib/learning/meaning-verification', () => ({ verifyVocabularyMeanings: verify, assertVerifiedMeanings: vi.fn() }));
import { generateNewSenseProposal, generateSentencesForWords } from '../../lib/learning/new-words';
const word = { id: 'bank', fields: { user_id: 'synthetic', language_profile_id: 'synthetic-profile', lemma: 'bank', display_text: 'bank', translation: 'banco', canonical_key: 'bank', total_uses: 99 } };
const familiar = { id: 'finance', fields: { user_id: 'synthetic', word_id: 'bank', translation: 'banco', is_primary: true, last_rating: 'good' as const, last_reviewed_at: '2026-01-01' } };
const proposal = { wordId: 'bank', translation: 'margem', part_of_speech: 'noun', explanation: 'Também pode ser a margem de um rio.', knownMeaning: 'banco', difficulty: 2 };
const answer = (value: unknown) => ({ content: JSON.stringify(value) });
const run = () => generateNewSenseProposal([word], new Map([['bank', [familiar]]]), 500, 'English', 'Intermediário (B1)', undefined, 'pt-BR');
describe('new sense teaching targets', () => {
  beforeEach(() => { ai.mockReset(); verify.mockReset(); verify.mockImplementation(async (items: Array<{id: string}>) => new Map(items.map(item => [item.id, { verdict: 'valid' }]))); });
  it('rejects a synonym when an independent reviewer matches the known sense', async () => {
    ai.mockResolvedValueOnce(answer({ target: { ...proposal, translation: 'instituição financeira' } })).mockResolvedValueOnce(answer({ sense_status: 'known_sense', matchedSenseId: 'finance' }));
    expect(await run()).toBeNull();
    expect(ai).toHaveBeenCalledTimes(2);
  });
  it('accepts a separately verified distinct target, supplying all registered senses', async () => {
    ai.mockResolvedValueOnce(answer({ target: proposal })).mockResolvedValueOnce(answer({ sense_status: 'new_sense', matchedSenseId: null }));
    expect(await run()).toMatchObject({ kind: 'new_sense', wordId: 'bank', translation: 'margem', knownMeaning: 'banco', explanation: proposal.explanation });
    expect(ai.mock.calls[1][0][1].content).toContain('finance');
  });
  it.each([['pt-BR', 'português'], ['es', 'espanhol'], ['en', 'inglês']] as const)('requests native explanations for %s while preserving the familiar gloss locale', async (locale, languageName) => {
    ai.mockResolvedValueOnce(answer({ target: proposal })).mockResolvedValueOnce(answer({ sense_status: 'new_sense', matchedSenseId: null }));
    const result = await generateNewSenseProposal([word], new Map([['bank', [familiar]]]), 500, 'English', 'B1', undefined, locale);
    expect(result).toMatchObject({ knownMeaning: 'banco', knownMeaningLocale: 'pt-BR' });
    expect(ai.mock.calls[0][0][0].content.toLowerCase()).toContain(`short explanation in ${languageName}`);
  });
  it('rejects same gloss without using the semantic reviewer', async () => {
    ai.mockResolvedValueOnce(answer({ target: { ...proposal, translation: ' BANCO ' } }));
    expect(await run()).toBeNull();
    expect(ai).toHaveBeenCalledTimes(1);
  });
  it('rejects uncertain semantic decisions and foreign matched sense IDs', async () => {
    for (const decision of [{ sense_status: 'uncertain' }, { sense_status: 'known_sense', matchedSenseId: 'not-owned' }, { sense_status: 'new_sense', matchedSenseId: 'finance' }]) {
      ai.mockResolvedValueOnce(answer({ target: proposal })).mockResolvedValueOnce(answer(decision));
      expect(await run()).toBeNull();
    }
  });
  it('skips proposal cost in foundation and on explicit poor review evidence', async () => {
    expect(await generateNewSenseProposal([word], new Map(), 299, 'English', 'B1')).toBeNull();
    expect(await generateNewSenseProposal([word], new Map([['bank', [{ ...familiar, fields: { ...familiar.fields, last_rating: 'forgot' } }]]]), 500, 'English', 'B1')).toBeNull();
    expect(ai).not.toHaveBeenCalled();
  });
  it('carries explicit target meaning and contrast into six contextual exercises', async () => {
    const texts = ['the bank is near', 'the bank is wide', 'the bank is wet', 'the bank is muddy', 'the bank is soft', 'the bank is green'];
    ai.mockResolvedValueOnce(answer({ sentences: texts.map(text => ({ text, word: 'bank', translation: 'a margem', supportWords: text.split(' ').filter(x => x !== 'bank').map(text => ({ text, translation: text })) })) }));
    const result = await generateSentencesForWords([{ id: 'target-bank-river', lemma: 'bank', translation: 'margem', knownMeaning: 'banco', kind: 'new_sense' }], ['near', 'wide', 'wet', 'muddy', 'soft', 'green'], 'English', 'B1');
    expect(result.sentencesByWord.get('target-bank-river')).toHaveLength(6);
    expect(ai.mock.calls[0][0][1].content).toContain('margem');
    expect(ai.mock.calls[0][0][1].content).toContain('banco');
    expect(verify).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ translation: 'margem', context: texts[0] })]), 'English', 'pt-BR');
  });
  it('recovers a missing sixth sense exercise with bounded rejection feedback', async () => {
    const sentence = (text: string) => ({ text, word: 'bank', translation: 'a margem', supportWords: text.split(' ').map(text => ({ text, translation: text })) });
    ai.mockResolvedValueOnce(answer({ sentences: ['the bank is near', 'the bank is wide', 'the bank is wet', 'the bank is muddy', 'the bank is soft'].map(sentence) }))
      .mockResolvedValueOnce(answer({ sentences: [sentence('the river is near')] }))
      .mockResolvedValueOnce(answer({ sentences: [sentence('the bank is green')] }));
    const result = await generateSentencesForWords([{ id: 'river', lemma: 'bank', translation: 'margem', kind: 'new_sense' }], ['near', 'wide', 'wet', 'muddy', 'soft', 'green'], 'English', 'B1');
    expect(result.sentencesByWord.get('river')).toHaveLength(6);
    expect(ai).toHaveBeenCalledTimes(3);
    expect(ai.mock.calls[2][0][1].content).toContain('target_occurrences');
    expect(ai.mock.calls[2][0][1].content).toContain('the bank is near');
  });
  it('withholds a target if any exercise teaches an incompatible sense', async () => {
    const adjectives = ['near', 'wide', 'wet', 'muddy', 'soft', 'green'];
    ai.mockResolvedValue(answer({ sentences: adjectives.map(adjective => ({ text: `the bank is ${adjective}`, word: 'bank', translation: 'o banco fica perto', supportWords: ['the', 'is', adjective].map(text => ({ text, translation: text })) })) }));
    verify.mockImplementation(async (items: Array<{id: string}>) => new Map(items.map((item, index) => [item.id, { verdict: index === 0 ? 'invalid' : 'valid' }])));
    const result = await generateSentencesForWords([{ id: 'river', lemma: 'bank', translation: 'margem', kind: 'new_sense' }], adjectives, 'English', 'B1');
    expect(result.sentencesByWord.get('river') ?? []).toHaveLength(0);
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
