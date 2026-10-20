import { describe, expect, it } from 'vitest';
import { createUiLanguageStorage } from '../../mobile/src/i18n/storage';

function memoryStore() {
  const values = new Map<string,string>();
  return { getItem: async (key:string)=>values.get(key)??null, setItem:async(key:string,value:string)=>{values.set(key,value);},removeItem:async(key:string)=>{values.delete(key);} };
}
describe('UI language storage', () => {
  it('uses only the confirmed locale belonging to the signed-in account', async () => {
    const storage=createUiLanguageStorage(memoryStore());
    await storage.saveAccount('A','es',2);
    expect(await storage.readAccount('A')).toEqual({nativeLanguageCode:'es',languageSettingsVersion:2});
    expect(await storage.readAccount('B')).toBeNull();
    await storage.clearAccount();
    expect(await storage.readAccount('A')).toBeNull();
  });
  it('serializes logout after pending persistence so late writes cannot restore it', async () => {
    const store=memoryStore();const storage=createUiLanguageStorage(store);
    const save=storage.saveAccount('A','en',3);const clear=storage.clearAccount();
    await Promise.all([save,clear]);
    expect(await storage.readAccount('A')).toBeNull();
  });
  it('rejects malformed or unknown persisted languages', async () => {
    const store=memoryStore();await store.setItem('talkito.ui-language.account',JSON.stringify({ownerId:'A',nativeLanguageCode:'fr',languageSettingsVersion:1}));
    expect(await createUiLanguageStorage(store).readAccount('A')).toBeNull();
  });
});
