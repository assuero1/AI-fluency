import { stopSpeechRecognition } from "@/speech/SpeechInput";
import { clearScopedAudio } from "@/audio/session-audio";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { onlineManager, skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { router } from 'expo-router';

import { apiRequest } from '@/api/client';
import { learningKeys, learningScopeController, publishLearningScopeAfter, resolveFreshProfileRefresh, resolveLearningScope, type LearningScope } from '@/api/query-keys';
import { clearLearningSession } from '@/auth/session-cleanup';
import { getSupabaseClient } from '@/auth/client';
import { createCommittedProfileTransitionController, type CommittedProfileTransitionSnapshot, type ProfileTransitionMutationResult, type ExpectedLanguageContext } from '@/auth/committed-profile-transition';
import { createProfileCleanupLifecycleBinding } from '@/auth/profile-cleanup-lifecycle';
import { bootstrapScopeNeedsTransition, confirmsObservedScope, sameProfileScope } from '@/auth/bootstrap-profile-reconciliation';
import { createRecoverableTransitionQueue } from '@/auth/session-transition';

export type LearningProfile = {
  capabilities?: { nativeLanguages: import("@talkito/contracts").NativeLanguageCode[]; learningContractVersion: number };
  user: { id: string; name: string; timezone: string; activeLanguageId: string; nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode; languageSettingsVersion?: number; dailyGoalMinutes?: number; reminderHour?: number | null };
  activeProfile: { id: string; languageCode: string; languageName: string; level: string; learningGoal: string; correctionStyle: string; audioEnabled: boolean; transcriptEnabled: boolean; calendarMemoryEnabled: boolean; weeklyConversationGoal: number; weeklyWordGoal: number } | null;
  languageProfiles: { id: string; languageCode: string; languageName: string; level: string }[];
};

type ProfileResponse = { ok: true; profile: LearningProfile };
type RefreshProfileOptions = {
  expectedLanguageContext?: ExpectedLanguageContext;
  previousScope?: LearningScope;
  observedScope?: LearningScope;
  beforePublish?: (profile: ProfileResponse) => void | Promise<void>;
};
type RunProfileTransitionOptions = RefreshProfileOptions & {
  beforeRefresh?: () => void | Promise<void>;
  afterPublish?: () => void | Promise<void>;
};
type LearningSessionValue = {
  session: Session | null | undefined;
  scope: LearningScope | null;
  profile: ProfileResponse | undefined;
  isResolving: boolean;
  error: Error | null;
  refreshProfile: (expectedProfileId?: string, options?: RefreshProfileOptions) => Promise<ProfileResponse>;
  profileTransition: CommittedProfileTransitionSnapshot;
  runProfileTransition: (mutate: () => Promise<ProfileTransitionMutationResult>, options?: RunProfileTransitionOptions) => Promise<void>;
  retryProfileResolution: () => Promise<void>;
  retryProfileCleanup: () => Promise<void>;
};

const LearningSessionContext = createContext<LearningSessionValue | null>(null);

export function LearningSessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const snapshot = useSyncExternalStore(learningScopeController.subscribe, learningScopeController.getSnapshot, learningScopeController.getSnapshot);
  const [profileTransitionController] = useState(() => createCommittedProfileTransitionController());
  const profileTransition = useSyncExternalStore(profileTransitionController.subscribe, profileTransitionController.getSnapshot, profileTransitionController.getSnapshot);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [resolutionUserId, setResolutionUserId] = useState<string | null>(null);
  const [transitionError, setTransitionError] = useState<Error | null>(null);
  const expectedProfileIdRef = useRef<string | null>(null);
  const manualProfileRefreshRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const attemptedBootstrapRef = useRef<ProfileResponse | undefined>(undefined);

  useEffect(() => {
    const supabase = getSupabaseClient();
    let active = true;
    let generation = 0;
    let pendingCleanupUserId: string | null = null;
    const transitions = createRecoverableTransitionQueue((error) => {
      if (active) setTransitionError(error);
    });

    const acceptSession = (next: Session | null) => {
      const currentGeneration = ++generation;
      return transitions.enqueue(async () => {
        if (!active || currentGeneration !== generation) return;
        const previous = learningScopeController.getSnapshot();
        if (!pendingCleanupUserId && next && previous.userId === next.user.id && previous.status !== 'signed-out') {
          setSession(next);
          setResolutionUserId((current) => current ?? next.user.id);
          setTransitionError(null);
          return;
        }

        attemptedBootstrapRef.current = undefined;
        sessionEpochRef.current += 1;
        learningScopeController.endSession();
        profileTransitionController.reset();
        setResolutionUserId(null);
        expectedProfileIdRef.current = null;
        manualProfileRefreshRef.current = false;
        setSession(undefined);
        pendingCleanupUserId ??= previous.userId;
        if (pendingCleanupUserId) {
          await clearLearningSession(queryClient, pendingCleanupUserId);
          pendingCleanupUserId = null;
        }
        if (!active || currentGeneration !== generation) return;
        if (!next) {
          setSession(null);
          setTransitionError(null);
          return;
        }
        learningScopeController.beginSession(next.user.id);
        setSession(next);
        setResolutionUserId(next.user.id);
        setTransitionError(null);
      });
    };

    void supabase.auth.getSession()
      .then(({ data }) => acceptSession(data.session))
      .catch((reason: unknown) => setTransitionError(reason instanceof Error ? reason : new Error('Não foi possível restaurar a sessão.')));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      const accepted = acceptSession(next);
      if (event === 'SIGNED_OUT') void accepted.then(() => router.replace('/')).catch(() => undefined);
      else void accepted.catch(() => undefined);
    });
    return () => {
      active = false;
      generation += 1;
      data.subscription.unsubscribe();
    };
  }, [profileTransitionController, queryClient]);

  const bootstrap = useQuery({
    queryKey: resolutionUserId ? learningKeys.bootstrapProfile(resolutionUserId) : learningKeys.bootstrapInactive,
    enabled: Boolean(resolutionUserId),
    queryFn: resolutionUserId ? ({ signal }) => apiRequest<ProfileResponse>('/api/profile', { signal }) : skipToken,
  });

  const acceptProfile = useCallback((data: ProfileResponse | undefined, expectedProfileId: string | null = null) => {
    if (!resolutionUserId || !data) return;
    const scope = resolveLearningScope(resolutionUserId, data.profile);
    if (expectedProfileId && scope?.profileId !== expectedProfileId) return;
    if (!scope || !learningScopeController.resolveProfile(resolutionUserId, scope.profileId, { ...(scope.nativeLanguageCode ? { nativeLanguageCode: scope.nativeLanguageCode, languageSettingsVersion: scope.languageSettingsVersion } : {}) })) return;
    queryClient.setQueryData(learningKeys.profile(scope), data);
    expectedProfileIdRef.current = null;
  }, [queryClient, resolutionUserId]);

  useEffect(() => {
    if (bootstrap.isSuccess && snapshot.status === 'resolving' && !manualProfileRefreshRef.current) acceptProfile(bootstrap.data);
  }, [acceptProfile, bootstrap.data, bootstrap.isSuccess, snapshot.status]);
  useEffect(() => {
    if (resolutionUserId && bootstrap.isSuccess && !bootstrap.data.profile.activeProfile) router.replace('/onboarding');
  }, [bootstrap.data?.profile.activeProfile, bootstrap.isSuccess, resolutionUserId]);

  const refreshProfile = useCallback(async (expectedProfileId?: string, options?: RefreshProfileOptions) => {
      if (!resolutionUserId) throw new Error('O perfil ainda não pode ser atualizado.');
      const sessionEpoch = sessionEpochRef.current;
      expectedProfileIdRef.current = expectedProfileId ?? null;
      manualProfileRefreshRef.current = true;
      const previousScope = options?.previousScope;
      const transitionStarted = previousScope
        ? learningScopeController.beginProfileTransition(previousScope)
        : learningScopeController.markResolving(resolutionUserId);
      if (!transitionStarted) {
        expectedProfileIdRef.current = null;
        manualProfileRefreshRef.current = false;
        throw new Error('A sessão mudou durante a atualização do perfil.');
      }
      try {
        const result = await bootstrap.refetch();
        if (sessionEpoch !== sessionEpochRef.current) throw new Error('A sessão mudou durante a atualização do perfil.');
        const freshScope = resolveFreshProfileRefresh(resolutionUserId, options?.observedScope ? null : expectedProfileId ?? null, result, options?.expectedLanguageContext);
        if (!freshScope || !result.data || (options?.observedScope && !confirmsObservedScope(options.observedScope, freshScope))) {
          throw result.error ?? new Error('Não foi possível confirmar o perfil ativo. Tente novamente.');
        }
        const published = await publishLearningScopeAfter(
          learningScopeController,
          freshScope,
          async () => {
            await options?.beforePublish?.(result.data!);
            if (sessionEpoch !== sessionEpochRef.current) throw new Error('A sessão mudou durante a atualização do perfil.');
          },
        );
        if (!published) throw new Error('A sessão mudou durante a atualização do perfil.');
        queryClient.setQueryData(learningKeys.profile(freshScope), result.data);
        expectedProfileIdRef.current = null;
        manualProfileRefreshRef.current = false;
        return result.data;
      } catch (refreshError) {
        expectedProfileIdRef.current = null;
        manualProfileRefreshRef.current = false;
        if (previousScope) learningScopeController.failProfileTransition(previousScope);
        throw refreshError;
      }
  }, [bootstrap, queryClient, resolutionUserId]);

  const runProfileTransition = useCallback((mutate: () => Promise<ProfileTransitionMutationResult>, options?: RunProfileTransitionOptions) => {
    if (!resolutionUserId) return Promise.reject(new Error('O perfil ainda não pode ser atualizado.'));
    const sessionEpoch = sessionEpochRef.current;
    return profileTransitionController.run(
      resolutionUserId,
      async () => {
        await stopSpeechRecognition();
        const oldScope = options?.previousScope ?? learningScopeController.getSnapshot().scope;
        if (oldScope) {
          await clearScopedAudio(oldScope);
          await queryClient.cancelQueries({ queryKey: learningKeys.scope(oldScope), exact: false }, { silent: true });
        }
        return mutate();
      },
      async (expectedProfileId, expectedLanguageContext) => {
        await options?.beforeRefresh?.();
        if (sessionEpoch !== sessionEpochRef.current) throw new Error('A sessão mudou durante a atualização do perfil.');
        await refreshProfile(expectedProfileId, { ...options, expectedLanguageContext });
      },
      options?.afterPublish,
    );
  }, [profileTransitionController, refreshProfile, resolutionUserId, queryClient]);

  const reconcileBootstrap = useCallback((previousScope: LearningScope, observedScope: LearningScope) => {
    return runProfileTransition(async () => ({ expectedProfileId: observedScope.profileId }), {
      previousScope,
      observedScope,
      afterPublish: () => {
        queryClient.removeQueries({ queryKey: learningKeys.scope(previousScope), exact: false });
      },
    });
  }, [queryClient, runProfileTransition]);

  useEffect(() => {
    const previousScope = snapshot.scope;
    const observedScope = resolveLearningScope(resolutionUserId, bootstrap.data?.profile);
    if (!bootstrap.isSuccess || !bootstrapScopeNeedsTransition(snapshot, observedScope)
      || manualProfileRefreshRef.current || profileTransitionController.getSnapshot().blocking || !previousScope || !observedScope) return;
    if (attemptedBootstrapRef.current === bootstrap.data) return;
    attemptedBootstrapRef.current = bootstrap.data;
    setTransitionError(null);
    const sessionEpoch = sessionEpochRef.current;
    void reconcileBootstrap(previousScope, observedScope).catch((error: unknown) => {
      // Confirmation failures remain recoverable through the existing transition barrier.
      if (sessionEpoch === sessionEpochRef.current && learningScopeController.getSnapshot().userId === previousScope.userId) {
        setTransitionError(error instanceof Error ? error : new Error('Não foi possível atualizar o perfil.'));
      }
    });
  }, [bootstrap.data, bootstrap.isSuccess, snapshot, profileTransitionController, resolutionUserId, reconcileBootstrap]);

  const retryProfileResolution = useCallback(async () => {
    if (!resolutionUserId) throw new Error('A sessão ainda não pode ser atualizada.');
    if (profileTransitionController.getSnapshot().blocking) {
      await profileTransitionController.retry(resolutionUserId);
      return;
    }
    const sessionEpoch = sessionEpochRef.current;
    setTransitionError(null);
    const result = await bootstrap.refetch();
    if (sessionEpoch !== sessionEpochRef.current) throw new Error('A sessão mudou durante a atualização do perfil.');
    if (!result.isSuccess || !result.data) throw result.error ?? new Error('Não foi possível atualizar o perfil.');
    if (profileTransitionController.getSnapshot().blocking) {
      await profileTransitionController.retry(resolutionUserId);
      return;
    }
    const current = learningScopeController.getSnapshot();
    const observed = resolveLearningScope(resolutionUserId, result.data.profile);
    if (current.scope && observed) {
      if (bootstrapScopeNeedsTransition(current, observed)) {
        attemptedBootstrapRef.current = result.data;
        await reconcileBootstrap(current.scope, observed);
      }
      return;
    }
    acceptProfile(result.data);
  }, [acceptProfile, bootstrap, profileTransitionController, resolutionUserId, reconcileBootstrap]);

  const retryProfileCleanup = useCallback(async () => {
    if (!resolutionUserId) return;
    await profileTransitionController.retryCleanup(resolutionUserId);
  }, [profileTransitionController, resolutionUserId]);

  useEffect(() => {
    if (!resolutionUserId) return;
    const lifecycle = createProfileCleanupLifecycleBinding(
      () => profileTransitionController.retryCleanup(resolutionUserId),
      (listener) => {
        const subscription = AppState.addEventListener('change', listener);
        return () => subscription.remove();
      },
      (listener) => onlineManager.subscribe(listener),
    );
    return lifecycle.mount();
  }, [profileTransitionController, resolutionUserId]);

  const value: LearningSessionValue = {
    session,
    scope: snapshot.scope,
    profile: snapshot.scope
      ? sameProfileScope(snapshot.scope, resolveLearningScope(resolutionUserId, bootstrap.data?.profile))
        ? bootstrap.data
        : queryClient.getQueryData<ProfileResponse>(learningKeys.profile(snapshot.scope))
      : undefined,
    isResolving: session === undefined || (Boolean(session) && !snapshot.scope),
    error: profileTransition.error ?? transitionError ?? bootstrap.error,
    refreshProfile,
    profileTransition,
    runProfileTransition,
    retryProfileResolution,
    retryProfileCleanup,
  };

  return <LearningSessionContext.Provider value={value}>{children}</LearningSessionContext.Provider>;
}

export function useLearningSession() {
  const value = useContext(LearningSessionContext);
  if (!value) throw new Error('LearningSessionProvider não foi configurado.');
  return value;
}

export function useLearningScope() {
  return useLearningSession().scope;
}
