import { QueryClient, QueryObserver, isCancelledError } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import {
  createLearningScopeController,
  isLearningScopeQueryable,
  learningQueryOptions,
  learningKeys,
  publishLearningScopeAfter,
  resolveFreshProfileRefresh,
  resolveLearningScope,
  type LearningScope,
} from '../../mobile/src/api/query-keys';
import { clearLearningQueries, invalidateLearning, invalidateTrainingOutcome } from '../../mobile/src/api/invalidate-learning';
import { ApiRequestCancelledError, classifyRequestFailure } from '../../mobile/src/api/errors';

const aEn = { userId: 'A', profileId: 'en' } satisfies LearningScope;
const aEs = { userId: 'A', profileId: 'es' } satisfies LearningScope;
const bEn = { userId: 'B', profileId: 'en' } satisfies LearningScope;

describe('mobile learning cache', () => {
  it('does not expose identity A data through identity B keys', () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.words(aEn, 'all', '', 1), { words: ['private-A'] });

    expect(client.getQueryData(learningKeys.words(bEn, 'all', '', 1))).toBeUndefined();
  });

  it('does not reuse English words or level after switching to Spanish', () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.words(aEn, 'all', '', 1), { words: ['hello'] });
    client.setQueryData(learningKeys.profile(aEn), { profile: { activeProfile: { level: 'B1' } } });

    expect(client.getQueryData(learningKeys.words(aEs, 'all', '', 1))).toBeUndefined();
    expect(client.getQueryData(learningKeys.profile(aEs))).toBeUndefined();
  });

  it('resolves the scope only from a matching session and active profile', () => {
    expect(resolveLearningScope('A', { user: { activeLanguageId: 'en' }, activeProfile: { id: 'en' } })).toEqual(aEn);
    expect(resolveLearningScope('A', { user: { activeLanguageId: 'en' }, activeProfile: { id: 'es' } })).toBeNull();
    expect(resolveLearningScope('', { user: { activeLanguageId: 'en' }, activeProfile: { id: 'en' } })).toBeNull();
  });

  it('stops treating a session as current synchronously when it ends', () => {
    const controller = createLearningScopeController();
    controller.beginSession('A');
    expect(controller.resolveProfile('A', 'en')).toBe(true);
    expect(controller.getSnapshot().scope).toEqual(aEn);

    const previous = controller.endSession();

    expect(previous).toEqual(aEn);
    expect(controller.getSnapshot()).toEqual({ status: 'signed-out', userId: null, scope: null });
    expect(controller.resolveProfile('A', 'es')).toBe(false);
    expect(controller.getSnapshot().scope).toBeNull();
  });

  it('cancels pending queries for the ended user and preserves other users', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let requestWasAborted = false;
    const pending = client.fetchQuery({
      queryKey: learningKeys.home(aEn),
      queryFn: ({ signal }) => new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          requestWasAborted = true;
          reject(signal.reason);
        }, { once: true });
      }),
    });
    client.setQueryData(learningKeys.words(aEn, 'all', '', 1), { words: ['private-A'] });
    client.setQueryData(learningKeys.words(bEn, 'all', '', 1), { words: ['private-B'] });
    await Promise.resolve();

    await clearLearningQueries(client, 'A');

    await expect(pending).rejects.toSatisfy(isCancelledError);
    expect(requestWasAborted).toBe(true);
    expect(client.getQueryData(learningKeys.words(aEn, 'all', '', 1))).toBeUndefined();
    expect(client.getQueryData(learningKeys.words(bEn, 'all', '', 1))).toEqual({ words: ['private-B'] });
  });

  it('does not execute or persist a manual refetch while learning scope is unavailable', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let calls = 0;
    const observer = new QueryObserver(client, learningQueryOptions(null, learningKeys.home, async () => {
      calls += 1;
      return { private: 'must-not-load' };
    }));

    await observer.refetch();

    expect(calls).toBe(0);
    expect(client.getQueryData(learningKeys.all)).toBeUndefined();
  });

  it('removes legacy personal data accidentally stored at the learning root', async () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.all, { private: 'legacy-A' });
    client.setQueryData(learningKeys.home(bEn), { private: 'B' });

    await clearLearningQueries(client, 'A');

    expect(client.getQueryData(learningKeys.all)).toBeUndefined();
    expect(client.getQueryData(learningKeys.home(bEn))).toEqual({ private: 'B' });
  });

  it('rejects cached profile data after a failed refresh and requires the expected fresh profile', () => {
    const oldEnglish = { ok: true as const, profile: { user: { activeLanguageId: 'en' }, activeProfile: { id: 'en' } } };
    const freshSpanish = { ok: true as const, profile: { user: { activeLanguageId: 'es' }, activeProfile: { id: 'es' } } };

    expect(resolveFreshProfileRefresh('A', 'es', { isSuccess: false, data: oldEnglish })).toBeNull();
    expect(resolveFreshProfileRefresh('A', 'es', { isSuccess: true, data: oldEnglish })).toBeNull();
    expect(resolveFreshProfileRefresh('A', 'es', { isSuccess: true, data: freshSpanish })).toEqual(aEs);
  });

  it('publishes onboarding scope only after durable navigation has been recorded', async () => {
    const controller = createLearningScopeController();
    const events: string[] = [];
    controller.beginSession('A');
    controller.subscribe(() => {
      if (controller.getSnapshot().status === 'ready') events.push('scope');
    });

    await publishLearningScopeAfter(controller, aEn, async () => {
      events.push('navigation');
    });

    expect(events).toEqual(['navigation', 'scope']);
    expect(controller.getSnapshot()).toEqual({ status: 'ready', userId: 'A', scope: aEn });
  });

  it('preserves the previous profile UI after a failed language refresh and permits retry', () => {
    const controller = createLearningScopeController();
    controller.beginSession('A');
    controller.resolveProfile('A', 'en');

    expect(controller.beginProfileTransition(aEn)).toBe(true);
    expect(controller.getSnapshot()).toEqual({ status: 'switching', userId: 'A', scope: aEn });
    expect(isLearningScopeQueryable(aEn, controller.getSnapshot())).toBe(false);

    expect(controller.failProfileTransition(aEn)).toBe(true);
    expect(controller.getSnapshot()).toEqual({ status: 'refresh-error', userId: 'A', scope: aEn });
    expect(controller.beginProfileTransition(aEn)).toBe(true);
    expect(controller.resolveProfile('A', 'es')).toBe(true);
    expect(controller.getSnapshot()).toEqual({ status: 'ready', userId: 'A', scope: aEs });
  });

  it('invalidates only requested domains inside the current scope', async () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.home(aEn), { value: 'home-A' });
    client.setQueryData(learningKeys.words(aEn, 'all', '', 1), { value: 'words-A' });
    client.setQueryData(learningKeys.progress(aEn), { value: 'progress-A' });
    client.setQueryData(learningKeys.home(bEn), { value: 'home-B' });

    await invalidateLearning(client, aEn, ['home', 'words']);

    expect(client.getQueryState(learningKeys.home(aEn))?.isInvalidated).toBe(true);
    expect(client.getQueryState(learningKeys.words(aEn, 'all', '', 1))?.isInvalidated).toBe(true);
    expect(client.getQueryState(learningKeys.progress(aEn))?.isInvalidated).toBe(false);
    expect(client.getQueryState(learningKeys.home(bEn))?.isInvalidated).toBe(false);
  });

  it('invalidates vocabulary candidates inside the current scope', async () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.vocabulary(aEn, 'conversation-1'), { groups: ['private-A'] });
    client.setQueryData(learningKeys.vocabulary(bEn, 'conversation-1'), { groups: ['private-B'] });

    await invalidateLearning(client, aEn, ['vocabulary']);

    expect(client.getQueryState(learningKeys.vocabulary(aEn, 'conversation-1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(learningKeys.vocabulary(bEn, 'conversation-1'))?.isInvalidated).toBe(false);
  });

  it('reflete treino concluído no calendário e na Home do perfil atual', async () => {
    const client = new QueryClient();
    client.setQueryData(learningKeys.home(aEn), { minutes: 0 });
    client.setQueryData(learningKeys.calendar(aEn, '2026-09'), { practiceSeconds: 0 });
    client.setQueryData(learningKeys.home(bEn), { minutes: 0 });
    client.setQueryData(learningKeys.calendar(bEn, '2026-09'), { practiceSeconds: 0 });

    await invalidateTrainingOutcome(client, aEn);

    expect(client.getQueryState(learningKeys.home(aEn))?.isInvalidated).toBe(true);
    expect(client.getQueryState(learningKeys.calendar(aEn, '2026-09'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(learningKeys.home(bEn))?.isInvalidated).toBe(false);
    expect(client.getQueryState(learningKeys.calendar(bEn, '2026-09'))?.isInvalidated).toBe(false);
  });

  it('distinguishes intentional cancellation from timeout and connectivity failures', () => {
    const cancelled = classifyRequestFailure({ callerAborted: true, timedOut: false });
    const timedOut = classifyRequestFailure({ callerAborted: false, timedOut: true });
    const offline = classifyRequestFailure({ callerAborted: false, timedOut: false });

    expect(cancelled).toBeInstanceOf(ApiRequestCancelledError);
    expect(cancelled.retryable).toBe(false);
    expect(timedOut.message).toContain('demorou demais');
    expect(timedOut.retryable).toBe(true);
    expect(offline.message).toContain('Sem conexão');
  });
});

describe('native language learning scope', () => {
  it('isolates translated data when only native language/version changes', () => {
    const before = { ...aEn, nativeLanguageCode: 'pt-BR' as const, languageSettingsVersion: 1 };
    const after = { ...aEn, nativeLanguageCode: 'es' as const, languageSettingsVersion: 2 };
    const client = new QueryClient();
    client.setQueryData(learningKeys.words(before, 'all', '', 1), { words: ['Portuguese gloss'] });
    expect(client.getQueryData(learningKeys.words(after, 'all', '', 1))).toBeUndefined();
    expect(isLearningScopeQueryable(before, { status:'ready',userId:'A',scope:after })).toBe(false);
  });
  it('preserves the account context when publishing the same profile', async () => {
    const controller = createLearningScopeController();controller.beginSession('A');
    const scope = { ...aEn,nativeLanguageCode:'en' as const,languageSettingsVersion:3 };
    await publishLearningScopeAfter(controller, scope);
    expect(controller.getSnapshot().scope).toEqual(scope);
  });
});

it('rejects a refetch of the same profile with stale language settings', () => {
  const data={profile:{user:{activeLanguageId:'en',nativeLanguageCode:'pt-BR' as const,languageSettingsVersion:1},activeProfile:{id:'en'}}};
  expect(resolveFreshProfileRefresh('A','en',{isSuccess:true,data},{nativeLanguageCode:'es',languageSettingsVersion:2})).toBeNull();
});
