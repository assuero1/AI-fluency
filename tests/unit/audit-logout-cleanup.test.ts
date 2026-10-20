import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

function loadCleanup(fail: string) {
  const calls: string[] = [];
  const action = (name: string) => vi.fn(() => {
    calls.push(name);
    if (name === fail && (name === 'generation' || name === 'abort')) throw new Error(name);
    return name === fail ? Promise.reject(new Error(name)) : Promise.resolve();
  });
  const dependencies: Record<string, unknown> = {
    ExpoSpeechRecognitionModule: { abort: action('abort') }, router: { replace: action('navigate') },
    clearLearningQueries: action('queries'), mobileQueryClient: {},
    learningScopeController: { getSnapshot: () => ({ userId: 'user' }), endSession: action('end') },
    audioCoordinator: { stop: action('audio') }, clearNativeAudioPreloads: action('preloads'),
    clearPlaybackRateMemory: action('rate'), mobileSpeechCache: { invalidateScope: action('cache') },
    stopAllSegmentedSpeech: action('segmented'), clearFirstPlayingMetrics: action('metrics'),
    speechGenerationCoordinator: { invalidate: action('generation') },
    getSupabaseClient: () => ({ auth: { signOut: action('signout') } }),
    clearAllPendingChatMessages: action('messages'), clearPendingAchievements: action('achievements'),
    clearFeedbackPreferences: action('preferences'), resetPurchasesIdentity: action('purchases'),
  };
  const source = readFileSync('mobile/src/auth/session-cleanup.ts', 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace(/export /g, '');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const methods = new Function(...Object.keys(dependencies), `${js}; return { run: signOutLearningSession, clear: clearLearningSession };`)(...Object.values(dependencies));
  return { calls, ...methods };
}

describe('AUD-012 logout survives cleanup failures', () => {
  for (const failure of ['generation', 'abort', 'queries', 'audio', 'messages', 'purchases']) {
    it(`signs out and navigates after ${failure} fails`, async () => {
      const { calls, run } = loadCleanup(failure);
      await run();
      expect(calls).toContain('signout');
      expect(calls).toContain('navigate');
      expect(calls).toContain('preferences');
      expect(calls).toContain('preloads');
    });
  }
});

it('preserves the identity transition barrier after attempting every cleanup', async () => {
  const { calls, clear } = loadCleanup('queries');
  await expect(clear({}, 'user')).rejects.toBeInstanceOf(AggregateError);
  expect(calls).toEqual(expect.arrayContaining(['generation', 'rate', 'metrics', 'cache', 'queries', 'abort', 'audio', 'segmented', 'preloads', 'messages', 'achievements', 'preferences', 'purchases']));
  expect(calls).not.toContain('signout');
});

it('navigates even when local auth signout rejects', async () => {
  const { calls, run } = loadCleanup('signout');
  await expect(run()).rejects.toThrow('signout');
  expect(calls.at(-1)).toBe('navigate');
});

it('resolves the transition barrier when every cleanup succeeds', async () => {
  const { calls, clear } = loadCleanup('none');
  await expect(clear({}, 'user')).resolves.toBeUndefined();
  expect(calls).toHaveLength(13);
});
