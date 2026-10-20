import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getRecord: vi.fn(), localization: vi.fn(), save: vi.fn(), translate: vi.fn(), verify: vi.fn(async () => undefined) }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ getRecord: mocks.getRecord, getSenseLocalization: mocks.localization, saveSenseLocalization: mocks.save }) }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: mocks.translate }));
vi.mock('@/lib/learning/meaning-verification', () => ({ assertVerifiedMeanings: mocks.verify }));
import { resolveSenseLocalization, senseTranslationHash } from '@/lib/learning/sense-localizations';
const sense = { id: 'sense-bank-money', fields: { user_id: 'owner', word_id: 'bank', translation: 'banco financeiro', translation_locale: 'pt-BR', sense_key: 'original-key', example_sentence: 'I deposited money at the bank.', review_interval_days: 12 } };
const word = { id: 'bank', fields: { user_id: 'owner', language_profile_id: 'profile', lemma: 'bank' } };
const input = { userId: 'owner', profileId: 'profile', senseId: sense.id, nativeLanguageCode: 'es' as const };

describe('sense localizations', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.getRecord.mockImplementation((table: string) => table === 'languageProfiles' ? { id: 'profile', fields: { language_code: 'en' } } : table === 'wordSenses' ? structuredClone(sense) : structuredClone(word)); mocks.localization.mockResolvedValue(null); mocks.save.mockImplementation((value: { translation: string }) => Promise.resolve(value)); });
  it('returns the original language without AI, writes or SRS changes', async () => {
    expect(await resolveSenseLocalization({ ...input, nativeLanguageCode: 'pt-BR' })).toEqual({ translation: 'banco financeiro', nativeLanguageCode: 'pt-BR', source: 'original' });
    expect(mocks.translate).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it('uses the same sense identity and context to translate another language', async () => {
    mocks.translate.mockResolvedValue({ content: 'banco financiero' });
    expect(await resolveSenseLocalization(input)).toEqual({ translation: 'banco financiero', nativeLanguageCode: 'es', source: 'localized' });
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ senseId: sense.id, nativeLanguageCode: 'es', userId: 'owner', profileId: 'profile' }));
    expect(mocks.translate.mock.calls[0][0][1].content).toContain('I deposited money at the bank.');
    expect(sense.fields.sense_key).toBe('original-key'); expect(sense.fields.review_interval_days).toBe(12);
  });
  it('uses a valid cached gloss and invalidates it after an original edit', async () => {
    mocks.localization.mockResolvedValue({ translation: 'banco financiero', sourceTranslationHash: senseTranslationHash(sense.fields) });
    expect((await resolveSenseLocalization(input)).translation).toBe('banco financiero');
    expect(mocks.translate).not.toHaveBeenCalled();
    mocks.getRecord.mockImplementation((table: string) => table === 'languageProfiles' ? { id: 'profile', fields: { language_code: 'en' } } : table === 'wordSenses' ? { ...sense, fields: { ...sense.fields, translation: 'margem do rio' } } : word);
    mocks.translate.mockResolvedValue({ content: 'orilla del río' });
    expect((await resolveSenseLocalization(input)).translation).toBe('orilla del río');
  });
  it('never returns an untranslated fallback when generation fails', async () => {
    mocks.translate.mockRejectedValue(new Error('offline'));
    await expect(resolveSenseLocalization(input)).rejects.toMatchObject({ code: 'translation_unavailable', status: 503 });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('rejects mismatched ownership before reading cached data or AI', async () => {
    await expect(resolveSenseLocalization({ ...input, profileId: 'other' })).rejects.toMatchObject({ status: 404 });
    expect(mocks.localization).not.toHaveBeenCalled(); expect(mocks.translate).not.toHaveBeenCalled();
  });
});

it('projects translated glosses without changing the records used for SRS', async () => {
  const { projectSensesForNativeLanguage } = await import('@/lib/learning/sense-localizations');
  const originals = new Map([['bank',[structuredClone(sense)]]]);
  mocks.getRecord.mockImplementation((table:string)=>table==='languageProfiles'?{id:'profile',fields:{language_code:'en'}}:table==='wordSenses'?structuredClone(sense):structuredClone(word));
  mocks.localization.mockResolvedValue(null);mocks.translate.mockResolvedValue({content:'banco financiero'});
  mocks.save.mockImplementation((value:{translation:string})=>Promise.resolve(value));
  const projected=await projectSensesForNativeLanguage({userId:'owner',profileId:'profile',words:[word] as never,sensesByWord:originals as never,nativeLanguageCode:'es'});
  expect(projected.get('bank')?.[0].fields.translation).toBe('banco financiero');
  expect(originals.get('bank')?.[0].fields.translation).toBe('banco financeiro');
  expect(projected.get('bank')?.[0].id).toBe(sense.id);
  expect(projected.get('bank')?.[0].fields.review_interval_days).toBe(12);
});

it('never persists an unapproved localized meaning', async () => {
 mocks.save.mockClear(); mocks.localization.mockResolvedValue(null); mocks.translate.mockResolvedValue({content:'banana'});
 mocks.getRecord.mockImplementation((table: string) => table === 'languageProfiles' ? {id:'profile',fields:{language_code:'en'}} : table === 'wordSenses' ? structuredClone(sense) : structuredClone(word));
 mocks.verify.mockRejectedValueOnce(new Error('Invalid meaning'));
 await expect(resolveSenseLocalization(input)).rejects.toMatchObject({status:503});
 expect(mocks.save).not.toHaveBeenCalled();
});
