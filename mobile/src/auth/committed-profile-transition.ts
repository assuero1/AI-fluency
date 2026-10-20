import type { NativeLanguageCode } from '@talkito/contracts';
export type ExpectedLanguageContext = { nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number };
export type CommittedProfileTransitionSnapshot = {
  phase: 'idle' | 'mutating' | 'server-committed' | 'publishing-scope' | 'scope-published';
  blocking: boolean;
  ownerId: string | null;
  expectedProfileId: string | null;
  error: Error | null;
  cleanupPhase: 'idle' | 'old-scope-cleanup-pending' | 'cleaning-old-scope';
  cleanupOwnerId: string | null;
  cleanupError: Error | null;
};

export type ProfileTransitionMutationResult = { expectedProfileId: string; expectedLanguageContext?: ExpectedLanguageContext };
type MutationResult = ProfileTransitionMutationResult;
type PublishScope = (expectedProfileId: string, expectedLanguageContext?: ExpectedLanguageContext) => void | Promise<void>;
type CleanupOldScope = () => void | Promise<void>;
type CleanupJob = { ownerId: string; cleanup: CleanupOldScope };

const initialSnapshot = (): CommittedProfileTransitionSnapshot => ({
  phase: 'idle', blocking: false, ownerId: null, expectedProfileId: null, error: null,
  cleanupPhase: 'idle', cleanupOwnerId: null, cleanupError: null,
});

export function createCommittedProfileTransitionController() {
  let snapshot = initialSnapshot();
  let transitionGeneration = 0;
  let lifecycleGeneration = 0;
  let cleanupAttemptGeneration = 0;
  let publishScope: PublishScope | null = null;
  let expectedLanguageContext: ExpectedLanguageContext | undefined;
  let pendingCleanup: CleanupOldScope | null = null;
  let publicationFlight: Promise<void> | null = null;
  let cleanupFlight: Promise<void> | null = null;
  let cleanupQueue: CleanupJob[] = [];
  const listeners = new Set<() => void>();
  const emit = (next: CommittedProfileTransitionSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const emitPrimary = (next: Pick<CommittedProfileTransitionSnapshot, 'phase' | 'blocking' | 'ownerId' | 'expectedProfileId' | 'error'>) => {
    emit({ ...snapshot, ...next });
  };
  const idlePrimary = () => emitPrimary({ phase: 'idle', blocking: false, ownerId: null, expectedProfileId: null, error: null });

  const launchCleanup = (ownerId: string, supersede: boolean): Promise<void> => {
    if (!supersede && cleanupFlight) return cleanupFlight;
    if (!cleanupQueue.length || cleanupQueue[0].ownerId !== ownerId) return Promise.resolve();
    const lifecycleToken = lifecycleGeneration;
    const attemptToken = ++cleanupAttemptGeneration;
    const drain = async () => {
      while (lifecycleToken === lifecycleGeneration && attemptToken === cleanupAttemptGeneration && cleanupQueue.length && cleanupQueue[0].ownerId === ownerId) {
        const job = cleanupQueue[0];
        emit({ ...snapshot, cleanupPhase: 'cleaning-old-scope', cleanupOwnerId: ownerId, cleanupError: null });
        try {
          await Promise.resolve().then(job.cleanup);
        } catch (reason) {
          if (lifecycleToken === lifecycleGeneration && attemptToken === cleanupAttemptGeneration && cleanupQueue[0] === job) {
            const error = reason instanceof Error ? reason : new Error('Não foi possível limpar o perfil anterior.');
            emit({ ...snapshot, cleanupPhase: 'old-scope-cleanup-pending', cleanupOwnerId: ownerId, cleanupError: error });
          }
          return;
        }
        if (lifecycleToken !== lifecycleGeneration || attemptToken !== cleanupAttemptGeneration || cleanupQueue[0] !== job) return;
        cleanupQueue.shift();
      }
      if (lifecycleToken === lifecycleGeneration && attemptToken === cleanupAttemptGeneration && cleanupQueue.length === 0) {
        emit({ ...snapshot, cleanupPhase: 'idle', cleanupOwnerId: null, cleanupError: null });
      }
    };
    const flight = drain().finally(() => {
      if (cleanupFlight === flight) cleanupFlight = null;
    });
    cleanupFlight = flight;
    return flight;
  };

  const retryCleanup = (ownerId: string): Promise<void> => launchCleanup(ownerId, true);

  const retry = (ownerId: string, replacement?: PublishScope): Promise<void> => {
    if (snapshot.ownerId !== ownerId || !snapshot.expectedProfileId || !snapshot.blocking) {
      return Promise.reject(new Error('Não há uma troca de idioma aguardando confirmação.'));
    }
    if (replacement) publishScope = replacement;
    if (!publishScope) return Promise.reject(new Error('A confirmação do perfil não está disponível.'));
    if (publicationFlight) return publicationFlight;
    const token = transitionGeneration;
    const expectedProfileId = snapshot.expectedProfileId;
    const activePublish = publishScope;
    emitPrimary({ phase: 'publishing-scope', blocking: true, ownerId, expectedProfileId, error: null });
    publicationFlight = Promise.resolve().then(() => activePublish(expectedProfileId, expectedLanguageContext)).then(
      () => {
        if (token === transitionGeneration && snapshot.ownerId === ownerId) {
          publishScope = null;
          emitPrimary({ phase: 'scope-published', blocking: false, ownerId, expectedProfileId, error: null });
          if (pendingCleanup) {
            cleanupQueue.push({ ownerId, cleanup: pendingCleanup });
            pendingCleanup = null;
            emit({ ...snapshot, cleanupPhase: 'old-scope-cleanup-pending', cleanupOwnerId: ownerId, cleanupError: null });
          }
          idlePrimary();
          void launchCleanup(ownerId, false);
        }
      },
      (reason: unknown) => {
        const error = reason instanceof Error ? reason : new Error('Não foi possível confirmar o perfil ativo.');
        if (token === transitionGeneration && snapshot.ownerId === ownerId) {
          emitPrimary({ phase: 'server-committed', blocking: true, ownerId, expectedProfileId, error });
        }
        throw error;
      },
    ).finally(() => {
      if (token === transitionGeneration) publicationFlight = null;
    });
    return publicationFlight;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    canWrite: (_ownerId: string) => !snapshot.blocking,
    run(ownerId: string, mutate: () => MutationResult | Promise<MutationResult>, nextPublishScope: PublishScope, cleanupOldScope?: CleanupOldScope): Promise<void> {
      if (snapshot.blocking) {
        return snapshot.ownerId === ownerId ? retry(ownerId) : Promise.reject(new Error('A sessão mudou durante a troca de idioma.'));
      }
      const token = ++transitionGeneration;
      if (snapshot.cleanupOwnerId && snapshot.cleanupOwnerId !== ownerId) {
        cleanupAttemptGeneration += 1;
        cleanupFlight = null;
        cleanupQueue = [];
        emit({ ...snapshot, cleanupPhase: 'idle', cleanupOwnerId: null, cleanupError: null });
      } else {
        cleanupQueue = cleanupQueue.filter((job) => job.ownerId === ownerId);
      }
      emitPrimary({ phase: 'mutating', blocking: true, ownerId, expectedProfileId: null, error: null });
      const mutation = Promise.resolve().then(mutate).then(
        async (result) => {
          if (token !== transitionGeneration || snapshot.ownerId !== ownerId) return;
          expectedLanguageContext = result.expectedLanguageContext;
          publishScope = nextPublishScope;
          pendingCleanup = cleanupOldScope ?? null;
          publicationFlight = null;
          emitPrimary({ phase: 'server-committed', blocking: true, ownerId, expectedProfileId: result.expectedProfileId, error: null });
          await retry(ownerId);
        },
        (reason: unknown) => {
          const error = reason instanceof Error ? reason : new Error('Não foi possível trocar o idioma.');
          if (token === transitionGeneration && snapshot.ownerId === ownerId) idlePrimary();
          throw error;
        },
      ).then(() => undefined);
      publicationFlight = mutation.finally(() => {
        if (token === transitionGeneration && !snapshot.blocking) publicationFlight = null;
      });
      return publicationFlight;
    },
    retry,
    retryCleanup,
    reset(ownerId?: string) {
      const activeOwner = snapshot.ownerId ?? snapshot.cleanupOwnerId;
      if (ownerId && activeOwner && activeOwner !== ownerId) return;
      transitionGeneration += 1;
      lifecycleGeneration += 1;
      cleanupAttemptGeneration += 1;
      publishScope = null;
      pendingCleanup = null;
      publicationFlight = null;
      cleanupFlight = null;
      cleanupQueue = [];
      emit(initialSnapshot());
    },
  };
}
