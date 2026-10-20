export type NameSaveSnapshot = {
  ownerId: string | null;
  status: 'idle' | 'saving' | 'saved' | 'error';
  savedValue: string | null;
  requestedValue: string | null;
  error: Error | null;
};

export function createLatestNameSaveController(save: (value: string) => void | Promise<void>) {
  let generation = 0;
  let snapshot: NameSaveSnapshot = { ownerId: null, status: 'idle', savedValue: null, requestedValue: null, error: null };
  let active: { token: number; ownerId: string; value: string; promise: Promise<void> } | null = null;
  let queued: { token: number; ownerId: string; value: string } | null = null;
  let cycle: { promise: Promise<void>; resolve: () => void } | null = null;
  const listeners = new Set<() => void>();
  const emit = (next: NameSaveSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const settleIdle = () => {
    if (active || queued) return;
    cycle?.resolve();
    cycle = null;
  };
  const currentCycle = () => {
    if (!cycle) {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      cycle = { promise, resolve };
    }
    return cycle.promise;
  };

  const start = (ownerId: string, value: string, token: number): Promise<void> => {
    emit({ ownerId, status: 'saving', savedValue: snapshot.ownerId === ownerId ? snapshot.savedValue : null, requestedValue: value, error: null });
    const promise = Promise.resolve().then(() => save(value)).then(
      () => {
        if (token !== generation || active?.promise !== promise) return;
        const next = queued;
        active = null;
        queued = null;
        if (next && next.token === token && next.ownerId === ownerId && next.value !== value) {
          start(next.ownerId, next.value, next.token);
          return;
        }
        emit({ ownerId, status: 'saved', savedValue: value, requestedValue: value, error: null });
        settleIdle();
      },
      (reason: unknown) => {
        const error = reason instanceof Error ? reason : new Error('Não foi possível salvar o nome.');
        if (token !== generation || active?.promise !== promise) return;
        const next = queued;
        active = null;
        queued = null;
        if (next && next.token === token && next.ownerId === ownerId && next.value !== value) {
          start(next.ownerId, next.value, next.token);
        } else {
          emit({ ownerId, status: 'error', savedValue: snapshot.savedValue, requestedValue: value, error });
          settleIdle();
        }
      },
    );
    active = { token, ownerId, value, promise };
    return promise;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isDirty(ownerId: string, rawValue: string) {
      const value = rawValue.trim();
      if (!value) return false;
      if (active?.ownerId === ownerId) return active.value !== value || snapshot.savedValue !== value;
      return snapshot.ownerId !== ownerId || snapshot.savedValue !== value;
    },
    prime(ownerId: string, value: string) {
      if (active) return;
      const clean = value.trim();
      emit({ ownerId, status: 'idle', savedValue: clean, requestedValue: clean, error: null });
    },
    submit(ownerId: string, rawValue: string) {
      const value = rawValue.trim();
      if (!value) return Promise.resolve();
      if (active?.ownerId === ownerId && active.value === value) return currentCycle();
      if (active?.ownerId === ownerId) {
        queued = { token: active.token, ownerId, value };
        emit({ ...snapshot, ownerId, status: 'saving', requestedValue: value, error: null });
        return currentCycle();
      }
      if (snapshot.ownerId === ownerId && snapshot.savedValue === value) {
        if (snapshot.status === 'error' || snapshot.requestedValue !== value) {
          emit({ ownerId, status: 'idle', savedValue: value, requestedValue: value, error: null });
        }
        return Promise.resolve();
      }
      const token = ++generation;
      queued = null;
      const result = currentCycle();
      start(ownerId, value, token);
      return result;
    },
    whenIdle() {
      if (!active && !queued) return Promise.resolve();
      return currentCycle();
    },
    reset(ownerId?: string) {
      if (ownerId && snapshot.ownerId && snapshot.ownerId !== ownerId) return;
      generation += 1;
      active = null;
      queued = null;
      emit({ ownerId: null, status: 'idle', savedValue: null, requestedValue: null, error: null });
      settleIdle();
    },
  };
}
