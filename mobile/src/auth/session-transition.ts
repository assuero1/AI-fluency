export function createRecoverableTransitionQueue(onError: (error: Error) => void) {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(task: () => T | Promise<T>) {
      const result = tail.then(task);
      tail = result.then(
        () => undefined,
        (reason: unknown) => {
          const error = reason instanceof Error ? reason : new Error('A transição de sessão falhou.');
          try {
            onError(error);
          } catch {
            // Reporting must not poison the queue; the returned transition still rejects.
          }
        },
      );
      return result;
    },
  };
}
