export type PracticeNavigationState = { busyKey: string | null; error: string | null };

export function createPracticeNavigationController(
  publish: (state: PracticeNavigationState) => void,
  errorMessage: (error: unknown) => string = (error) => error instanceof Error ? error.message : 'Não foi possível iniciar a prática.',
) {
  let state: PracticeNavigationState = { busyKey: null, error: null };
  let focused = false;
  let generation = 0;
  let activeToken: symbol | null = null;
  const emit = (next: PracticeNavigationState) => { state = next; publish(next); };
  const reset = () => { generation += 1; activeToken = null; emit({ busyKey: null, error: null }); };

  return {
    getSnapshot: () => state,
    focus() { focused = true; reset(); },
    blur() { focused = false; reset(); },
    async run<T>(key: string, action: () => Promise<T>, navigate: (value: T) => void) {
      if (!focused || activeToken) return false;
      const token = Symbol(key);
      activeToken = token;
      const ownGeneration = generation;
      emit({ busyKey: key, error: null });
      try {
        const value = await action();
        if (!focused || ownGeneration !== generation) return false;
        // Busy can clear before navigation, but the transition lock belongs to
        // this token until blur confirms that the pushed screen took focus.
        emit({ busyKey: null, error: null });
        navigate(value);
        return true;
      } catch (error) {
        if (focused && ownGeneration === generation && activeToken === token) {
          activeToken = null;
          emit({ busyKey: null, error: errorMessage(error) });
        }
        return false;
      }
    },
  };
}
