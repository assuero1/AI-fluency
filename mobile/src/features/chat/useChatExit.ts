import { useEffect, useState, useSyncExternalStore } from 'react';

export type ChatServerStatus = 'active' | 'completed' | 'abandoned' | string;
export type ChatExitDialogName = 'abandon' | 'finish';
export type ChatExitIntent = 'continue' | 'leave' | 'abandon' | 'finish';
export const TERMINAL_CLEANUP_NOTICE = 'A conversa foi encerrada, mas parte da limpeza local não foi concluída.';
export type ChatDestination =
  | { pathname: '/home'; params?: { cleanupNotice: string } }
  | { pathname: '/summary'; params: { conversationId: string; cleanupNotice?: string } };
export type ChatTerminalResult = {
  status?: ChatServerStatus;
  redirectTo?: string;
  achievementsUnlocked?: unknown[];
};

export type ChatExitSnapshot = {
  status: ChatServerStatus;
  dialog: ChatExitDialogName | null;
  busy: 'abandon' | 'finish' | 'reconcile' | null;
  error: string | null;
  needsReconciliation: boolean;
  canMutate: boolean;
};

export type ChatExitDependencies = {
  conversationId?: string;
  initialStatus: ChatServerStatus;
  postAbandon: () => Promise<ChatTerminalResult>;
  postFinish: () => Promise<ChatTerminalResult>;
  reconcileStatus: () => Promise<ChatServerStatus>;
  recoverFinishResult?: () => Promise<ChatTerminalResult>;
  prepareTerminal?: () => void | Promise<void>;
  cleanupAbandon: (result: ChatTerminalResult) => void | Promise<void>;
  completeFinish: (result: ChatTerminalResult) => void | Promise<void>;
  onCleanupError?: (error: Error, intent: 'abandon' | 'finish') => void;
  navigate: (destination: ChatDestination) => void;
};

/** Permission/system overlays can make iOS inactive without leaving the app. */
export function handleChatAppState(state: string, reconcile: () => Promise<void>, suspend: () => void) {
  if (state === 'active') void reconcile();
  else if (state === 'background') suspend();
}

export function isActiveChatStatus(status: ChatServerStatus) {
  return status === 'active';
}

export function mapChatRedirect(
  redirectTo: string | undefined,
  conversationId: string,
  fallback: 'abandon' | 'finish' = 'abandon',
): ChatDestination {
  const fallbackDestination: ChatDestination = fallback === 'finish'
    ? { pathname: '/summary', params: { conversationId } }
    : { pathname: '/home' };
  if (!redirectTo) return fallbackDestination;
  try {
    const url = new URL(redirectTo, 'https://talkito.invalid');
    if (url.pathname === '/' || url.pathname === '/home') return { pathname: '/home' };
    if (url.pathname === '/resumo' || url.pathname === '/summary') {
      return {
        pathname: '/summary',
        params: { conversationId: url.searchParams.get('conversationId')?.trim() || conversationId },
      };
    }
  } catch {
    return fallbackDestination;
  }
  return fallbackDestination;
}

export function createChatExitController(initialDependencies: ChatExitDependencies) {
  let dependencies = initialDependencies;
  let snapshot = deriveSnapshot({
    status: initialDependencies.initialStatus,
    dialog: null,
    busy: null,
    error: null,
    needsReconciliation: false,
  });
  let operation: Promise<void> | null = null;
  let uncertainIntent: 'abandon' | 'finish' | null = null;
  let pendingNavigationAction: unknown = null;
  const listeners = new Set<() => void>();

  const emit = (patch: Partial<Omit<ChatExitSnapshot, 'canMutate'>>) => {
    snapshot = deriveSnapshot({ ...snapshot, ...patch });
    listeners.forEach((listener) => listener());
  };

  const finishAbandon = async (result: ChatTerminalResult) => {
    uncertainIntent = null;
    emit({ status: result.status ?? 'abandoned', dialog: null, busy: 'abandon', error: null, needsReconciliation: false });
    let cleanupFailed = false;
    try {
      await dependencies.cleanupAbandon(result);
    } catch (error) {
      cleanupFailed = true;
      const cleanupError = toError(error);
      emit({ error: cleanupError.message });
      dependencies.onCleanupError?.(cleanupError, 'abandon');
    } finally {
      dependencies.navigate(withCleanupNotice(mapChatRedirect(result.redirectTo, dependencies.conversationId ?? '', 'abandon'), cleanupFailed));
      pendingNavigationAction = null;
    }
  };

  const finishCompletion = async (result: ChatTerminalResult) => {
    uncertainIntent = null;
    emit({ status: result.status ?? 'completed', dialog: null, busy: 'finish', error: null, needsReconciliation: false });
    let cleanupFailed = false;
    try {
      await dependencies.completeFinish(result);
    } catch (error) {
      cleanupFailed = true;
      const cleanupError = toError(error);
      emit({ error: cleanupError.message });
      dependencies.onCleanupError?.(cleanupError, 'finish');
    } finally {
      dependencies.navigate(withCleanupNotice(mapChatRedirect(result.redirectTo, dependencies.conversationId ?? '', 'finish'), cleanupFailed));
      pendingNavigationAction = null;
    }
  };

  const reconcileInsideOperation = async () => {
    const status = await dependencies.reconcileStatus();
    emit({ status, error: null, needsReconciliation: false });
    if (status === 'abandoned') {
      await finishAbandon({ status, redirectTo: '/' });
      return false;
    }
    if (status === 'completed' && uncertainIntent === 'finish') {
      let recovered: ChatTerminalResult = { status };
      try {
        recovered = await dependencies.recoverFinishResult?.() ?? recovered;
      } catch {
        // Achievements remain persisted on the server and any existing local queue is preserved.
      }
      await finishCompletion({ ...recovered, status, redirectTo: recovered.redirectTo ?? `/resumo?conversationId=${encodeURIComponent(dependencies.conversationId ?? '')}` });
      return false;
    }
    if (status !== 'active') {
      uncertainIntent = null;
      pendingNavigationAction = null;
      emit({ dialog: null });
    }
    return status === 'active';
  };

  const run = (busy: 'abandon' | 'finish' | 'reconcile', task: () => Promise<void>) => {
    if (operation) return operation;
    emit({ busy, error: null });
    operation = Promise.resolve()
      .then(task)
      .catch((error: unknown) => {
        emit({ error: errorMessage(error), needsReconciliation: busy !== 'reconcile' || snapshot.needsReconciliation });
      })
      .finally(() => {
        operation = null;
        emit({ busy: null });
      });
    return operation;
  };

  const controller = {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    updateDependencies(next: ChatExitDependencies) {
      const identityChanged = dependencies.conversationId !== next.conversationId;
      dependencies = next;
      if (identityChanged) {
        uncertainIntent = null;
        pendingNavigationAction = null;
        emit({ status: next.initialStatus, dialog: null, busy: null, error: null, needsReconciliation: false });
      }
    },
    setServerStatus(status: ChatServerStatus) {
      if (snapshot.status !== 'active' && status === 'active') return;
      if (snapshot.status !== status) emit({ status });
    },
    leave(action?: unknown) {
      if (snapshot.busy) return;
      if (snapshot.dialog) {
        controller.continue();
        return;
      }
      if (snapshot.status !== 'active') {
        dependencies.navigate({ pathname: '/home' });
        return;
      }
      pendingNavigationAction = action ?? null;
      emit({ dialog: 'abandon', error: null });
    },
    continue() {
      if (snapshot.busy) return;
      pendingNavigationAction = null;
      emit({ dialog: null, error: snapshot.needsReconciliation ? snapshot.error : null });
    },
    requestFinish() {
      if (snapshot.status !== 'active' || snapshot.busy) return;
      pendingNavigationAction = null;
      emit({ dialog: 'finish', error: null });
    },
    suspend() {
      if (snapshot.status === 'active') emit({ needsReconciliation: true });
    },
    reconcile() {
      if (!snapshot.needsReconciliation || snapshot.busy) return operation ?? Promise.resolve();
      return run('reconcile', async () => { await reconcileInsideOperation(); });
    },
    abandon() {
      if (snapshot.busy) return operation ?? Promise.resolve();
      if (snapshot.status !== 'active') return Promise.resolve();
      uncertainIntent = 'abandon';
      return run('abandon', async () => {
        if (dependencies.prepareTerminal) await dependencies.prepareTerminal();
        if (snapshot.needsReconciliation && !(await reconcileInsideOperation())) return;
        const result = await dependencies.postAbandon();
        await finishAbandon(result);
      });
    },
    finish() {
      if (snapshot.busy) return operation ?? Promise.resolve();
      if (snapshot.status !== 'active') return Promise.resolve();
      uncertainIntent = 'finish';
      return run('finish', async () => {
        if (dependencies.prepareTerminal) await dependencies.prepareTerminal();
        if (snapshot.needsReconciliation && !(await reconcileInsideOperation())) return;
        const result = await dependencies.postFinish();
        await finishCompletion(result);
      });
    },
    getPendingNavigationAction: () => pendingNavigationAction,
  };

  return controller;
}

export function useChatExit(dependencies: ChatExitDependencies) {
  const [controller] = useState(() => createChatExitController(dependencies));
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => {
    controller.updateDependencies(dependencies);
    controller.setServerStatus(dependencies.initialStatus);
  }, [controller, dependencies]);
  return { ...snapshot, ...controller };
}

function deriveSnapshot(snapshot: Omit<ChatExitSnapshot, 'canMutate'> | ChatExitSnapshot): ChatExitSnapshot {
  return {
    ...snapshot,
    canMutate: snapshot.status === 'active' && !snapshot.needsReconciliation && snapshot.busy === null,
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message.trim()
    ? error.message
    : 'Não foi possível confirmar o encerramento. Tente novamente.';
}

function toError(error: unknown) {
  return error instanceof Error ? error : new Error('Parte da limpeza local não foi concluída.');
}

function withCleanupNotice(destination: ChatDestination, failed: boolean): ChatDestination {
  if (!failed) return destination;
  return destination.pathname === '/home'
    ? { pathname: '/home', params: { cleanupNotice: TERMINAL_CLEANUP_NOTICE } }
    : { pathname: '/summary', params: { ...destination.params, cleanupNotice: TERMINAL_CLEANUP_NOTICE } };
}
