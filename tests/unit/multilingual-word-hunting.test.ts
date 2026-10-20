import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ list: vi.fn(), project: vi.fn() }));
vi.mock('../../lib/learning/word-senses', () => ({ listSensesByWordIds: mocks.list }));
vi.mock('../../lib/learning/sense-localizations', () => ({ projectSensesForNativeLanguage: mocks.project }));
import { selectHuntWords } from '../../lib/learning/word-hunting';
import type { TeableClient } from '../../lib/supabase/client';
describe('hunt mission native language', () => {
  it.each([['es', 'manzana'], ['en', 'apple'], ['pt-BR', 'maçã']] as const)('projects the existing sense into %s without changing the saved gloss', async (nativeLanguageCode, translation) => {
    const word = { id:'word', fields:{user_id:'owner', language_profile_id:'profile', lemma:'apple', translation:'pomme', translation_locale:'es', forms_json:'["apples"]'} };
    mocks.list.mockResolvedValue(new Map([['word', [{id:'sense',fields:{translation:'pomme',is_primary:true}}]]]));
    mocks.project.mockResolvedValue(new Map([['word', [{id:'sense',fields:{translation,is_primary:true}}]]]));
    // Use a distinct source locale to exercise projection for every destination.
    word.fields.translation_locale = nativeLanguageCode === 'es' ? 'pt-BR' : 'es';
    const client = { listRecordsWhereAll: vi.fn(async () => [word]) } as unknown as TeableClient;
    const result = await selectHuntWords(client, 'owner', 'profile', {specificWordIds:['word'],nativeLanguageCode});
    expect(result).toEqual([{wordId:'word',lemma:'apple',translation,forms:['apples']}]);
    expect(word.fields.translation).toBe('pomme');
    expect(mocks.project).toHaveBeenLastCalledWith(expect.objectContaining({userId:'owner',profileId:'profile',nativeLanguageCode}));
  });
  it('keeps legacy Portuguese gloss reads independent of AI', async () => {
    mocks.project.mockClear();
    const client = {listRecordsWhereAll: vi.fn(async () => [{id:'word',fields:{lemma:'apple',translation:'maçã'}}])} as unknown as TeableClient;
    expect((await selectHuntWords(client,'owner','profile',{specificWordIds:['word'],nativeLanguageCode:'pt-BR'}))[0].translation).toBe('maçã');
    expect(mocks.project).not.toHaveBeenCalled();
  });
});
