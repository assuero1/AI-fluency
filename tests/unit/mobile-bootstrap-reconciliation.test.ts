import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { bootstrapScopeNeedsTransition, confirmsObservedScope, sameProfileScope } from '../../mobile/src/auth/bootstrap-profile-reconciliation';
import { createCommittedProfileTransitionController } from '../../mobile/src/auth/committed-profile-transition';
import { createLearningScopeController, learningKeys, publishLearningScopeAfter, type LearningScope } from '../../mobile/src/api/query-keys';

const pt: LearningScope = { userId: 'u', profileId: 'p', nativeLanguageCode: 'pt-BR', languageSettingsVersion: 1 };
const es: LearningScope = { ...pt, nativeLanguageCode: 'es', languageSettingsVersion: 2 };
const en: LearningScope = { ...pt, nativeLanguageCode: 'en', languageSettingsVersion: 3 };

function ready() {
  return createLearningScopeController({ status: 'ready', userId: 'u', scope: pt });
}

describe('remote bootstrap reconciliation', () => {
  it.each([es, en])('keeps PT cached through the barrier and publishes the confirmed context %j', async (confirmed) => {
    const scope = ready();
    const barrier = createCommittedProfileTransitionController();
    const cache = new QueryClient();
    cache.setQueryData(learningKeys.profile(pt), 'old PT');
    const observed = es;
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), observed)).toBe(true);
    let release!: () => void;
    const refetch = new Promise<void>((resolve) => { release = resolve; });
    const cleanup = vi.fn(() => cache.removeQueries({ queryKey: learningKeys.scope(pt) }));
    const flight = barrier.run('u', async () => ({ expectedProfileId: es.profileId }), async () => {
      scope.beginProfileTransition(pt);
      await refetch;
      expect(confirmsObservedScope(observed, confirmed)).toBe(true);
      await publishLearningScopeAfter(scope, confirmed);
      cache.setQueryData(learningKeys.profile(confirmed), 'confirmed');
    }, cleanup);
    await vi.waitFor(() => expect(scope.getSnapshot().status).toBe('switching'));
    expect(barrier.getSnapshot().blocking).toBe(true);
    expect(scope.getSnapshot().scope).toEqual(pt);
    expect(sameProfileScope(pt, es)).toBe(false);
    expect(cache.getQueryData(learningKeys.profile(pt))).toBe('old PT');
    expect(cleanup).not.toHaveBeenCalled();
    release();
    await flight;
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
    expect(scope.getSnapshot().scope).toEqual(confirmed);
    expect(cache.getQueryData(learningKeys.profile(confirmed))).toBe('confirmed');
    expect(cache.getQueryData(learningKeys.profile(pt))).toBeUndefined();
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), es)).toBe(false);
  });

  it('confirms a newer target profile with unchanged native version on retry', async () => {
    const scope = ready();
    const observed = { ...pt, profileId: 'p2' };
    const confirmed = { ...pt, profileId: 'p3' };
    const barrier = createCommittedProfileTransitionController();
    const mutate = vi.fn(async () => ({ expectedProfileId: observed.profileId }));
    let online = false;
    const publish = vi.fn(async () => {
      if (!online) throw new Error('offline');
      expect(confirmsObservedScope(observed, confirmed)).toBe(true);
      await publishLearningScopeAfter(scope, confirmed);
    });
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), observed)).toBe(true);
    await expect(barrier.run('u', mutate, publish)).rejects.toThrow('offline');
    online = true;
    await barrier.retry('u');
    expect(scope.getSnapshot().scope).toEqual(confirmed);
    expect(mutate).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('ignores delayed lower versions, duplicate data and foreign users', () => {
    const scope = ready();
    scope.resolveProfile('u', 'p', en);
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), es)).toBe(false);
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), en)).toBe(false);
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), { ...en, userId: 'other' })).toBe(false);
    expect(confirmsObservedScope(es, pt)).toBe(false);
    expect(confirmsObservedScope(es, { ...es, nativeLanguageCode: 'en' })).toBe(false);
  });

  it('cannot publish or schedule cleanup after logout during confirmation', async () => {
    const scope = ready();
    const barrier = createCommittedProfileTransitionController();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const cleanup = vi.fn();
    const flight = barrier.run('u', async () => ({ expectedProfileId: 'p' }), async () => {
      scope.beginProfileTransition(pt);
      await pending;
      expect(await publishLearningScopeAfter(scope, es)).toBe(false);
    }, cleanup);
    await vi.waitFor(() => expect(scope.getSnapshot().status).toBe('switching'));
    scope.endSession();
    barrier.reset();
    release();
    await flight;
    expect(scope.getSnapshot().scope).toBeNull();
    expect(cleanup).not.toHaveBeenCalled();
    expect(bootstrapScopeNeedsTransition(scope.getSnapshot(), es)).toBe(false);
  });
});
