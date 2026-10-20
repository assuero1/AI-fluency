import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ headers: new Headers(), sessions: [] as Array<{id:string;fields:Record<string,unknown>}>, create: vi.fn(), ai: vi.fn() }));
vi.mock('@/lib/ai/client', () => ({ createChatCompletion: state.ai }));
vi.mock('next/headers', () => ({ headers: async () => state.headers }));
vi.mock('@/lib/learning/profile', () => ({ getSessionUser: async () => ({ id:'owner', fields:{native_language_code:'es',language_settings_version:3,native_language_expansion_enabled:true} }), getActiveLanguageProfile:async()=>({id:'profile',fields:{language_code:'ja'}}) }));
vi.mock('@/lib/supabase/client', () => ({ getTeableClient: () => ({ listRecordsWhereAll:async()=>state.sessions, createRecord:state.create }), TeableRequestError: class extends Error {} }));
import { startNewWordsPractice } from '@/lib/learning/new-words';

describe('language-aware session creation', () => {
  beforeEach(() => { vi.stubEnv('NATIVE_LANGUAGE_EXPANSION_ENABLED','true'); state.headers=new Headers();state.sessions=[];state.create.mockReset().mockImplementation(async (_table, fields) => ({id:'session',fields})); });
  it('captures native language and account version for v2 transaction', async () => {
    state.headers.set('X-Talkito-Learning-Contract','2');
    state.headers.set('X-Talkito-Language-Settings-Version','3');
    await startNewWordsPractice({count:1});
    expect(state.create).toHaveBeenCalledWith('practiceSessions',expect.objectContaining({native_language_code:'es',target_language_code:'ja',content_contract_version:2,expected_language_settings_version:3}));
  });
  it('captures Portuguese for legacy callers on an account changed elsewhere', async () => {
    await startNewWordsPractice({count:1});
    expect(state.create).toHaveBeenCalledWith('practiceSessions',expect.objectContaining({native_language_code:'pt-BR',content_contract_version:1}));
  });
  it('rejects outdated new-client settings before session writes', async () => {
    state.headers.set('X-Talkito-Learning-Contract','2');state.headers.set('X-Talkito-Language-Settings-Version','2');
    await expect(startNewWordsPractice({count:1})).rejects.toMatchObject({code:'language_settings_conflict'});
    expect(state.create).not.toHaveBeenCalled();
  });
  it('returns update-required for legacy callers with an incompatible live session', async () => {
    state.sessions=[{id:'existing',fields:{type:'new_words',status:'active',native_language_code:'es',target_language_code:'ja',content_contract_version:2}}];
    await expect(startNewWordsPractice({count:1})).rejects.toMatchObject({code:'client_update_required'});
    expect(state.create).not.toHaveBeenCalled();
  });
});

describe('generation language instructions', () => {
  it('generates new glosses in the explicitly captured native language', async () => {
    const { generateNewWordProposals } = await import('@/lib/learning/new-words');
    state.ai.mockResolvedValue({content: JSON.stringify({words:[{lemma:'bread',translation:'pan',part_of_speech:'noun'}]})});
    const result = await generateNewWordProposals([],[],1,'en','Iniciante',undefined,'es');
    expect(result[0].translation).toBe('pan');
    expect(state.ai.mock.calls.at(-1)?.[0][0].content).toContain('tradução em espanhol');
    expect(state.ai.mock.calls.at(-1)?.[0][0].content).not.toContain('tradução em português brasileiro');
  });
});

describe('localized evaluation fallback', () => {
  it('keeps feedback in the snapshot language when AI is unavailable', async () => {
    const { fallbackJudgment } = await import('@/lib/learning/new-words-validation');
    expect(fallbackJudgment('pan','pan','es').feedback).toBe('¡Así es!');
    expect(fallbackJudgment('wrong','bread','en').feedback).toBe('That is not the translation yet. Check the expected translation and continue.');
  });
});

vi.mock("../../lib/learning/meaning-verification", async () => {
  const approved = await import("../helpers/verified-meanings");
  return { verifyVocabularyMeanings: vi.fn(approved.verifyVocabularyMeanings), assertVerifiedMeanings: vi.fn(approved.assertVerifiedMeanings) };
});
