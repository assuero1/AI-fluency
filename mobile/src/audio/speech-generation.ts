type SpeechGeneration = {
  ownerId: string;
  generation: number;
  controller: AbortController;
};

export type SpeechGenerationCoordinator = ReturnType<typeof createSpeechGenerationCoordinator>;

export function createSpeechGenerationCoordinator() {
  let generation = 0;
  let current: SpeechGeneration | null = null;

  return {
    begin(ownerId: string) {
      current?.controller.abort();
      const operation = { ownerId, generation: ++generation, controller: new AbortController() };
      current = operation;
      return operation;
    },
    isCurrent(operation: SpeechGeneration) {
      return current === operation && generation === operation.generation && !operation.controller.signal.aborted;
    },
    finish(operation: SpeechGeneration) {
      if (current === operation) current = null;
    },
    cancel(ownerId: string) {
      if (current?.ownerId !== ownerId) return;
      current.controller.abort();
      current = null;
      generation += 1;
    },
    invalidate() {
      current?.controller.abort();
      current = null;
      generation += 1;
    },
  };
}

export async function runSpeechGeneration<T>(
  coordinator: SpeechGenerationCoordinator,
  ownerId: string,
  synthesize: (signal: AbortSignal) => Promise<T>,
  play: (value: T, signal: AbortSignal) => Promise<boolean | void>,
) {
  const operation = coordinator.begin(ownerId);
  try {
    const value = await synthesize(operation.controller.signal);
    if (!coordinator.isCurrent(operation)) return false;
    const played = await play(value, operation.controller.signal);
    if (played === false) return false;
    return coordinator.isCurrent(operation);
  } catch (error) {
    if (operation.controller.signal.aborted) return false;
    throw error;
  } finally {
    coordinator.finish(operation);
  }
}

export function interruptSpeechGeneration(
  coordinator: SpeechGenerationCoordinator,
  stopPlayback: () => void,
) {
  coordinator.invalidate();
  stopPlayback();
}

export const speechGenerationCoordinator = createSpeechGenerationCoordinator();
