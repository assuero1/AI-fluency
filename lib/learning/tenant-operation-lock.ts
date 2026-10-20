export function createTenantScopedOperationLock<TResult>() {
  const pending = new Map<string, Promise<TResult>>();
  return {
    run(key: string, operation: () => Promise<TResult>) {
      const existing = pending.get(key);
      if (existing) return existing;
      const current = operation();
      pending.set(key, current);
      return current.finally(() => {
        if (pending.get(key) === current) pending.delete(key);
      });
    },
  };
}
