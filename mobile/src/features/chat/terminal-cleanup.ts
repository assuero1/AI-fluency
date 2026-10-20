export type TerminalCleanupFamily = 'audio-generation' | 'audio-playback' | 'dictation' | 'pending-message' | 'achievements-storage' | 'learning-cache' | 'feedback';

export type TerminalCleanupFailure = {
  family: TerminalCleanupFamily;
  message: string;
};

export class TerminalCleanupError extends Error {
  constructor(readonly failures: TerminalCleanupFailure[]) {
    super(failures.map((failure) => `${failure.family}: ${failure.message}`).join(' · '));
    this.name = 'TerminalCleanupError';
  }
}

export async function runTerminalCleanup(steps: { family: TerminalCleanupFamily; run: () => void | Promise<void> }[]) {
  const failures: TerminalCleanupFailure[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      failures.push({
        family: step.family,
        message: error instanceof Error && error.message.trim() ? error.message : 'Falha de limpeza local.',
      });
    }
  }
  if (failures.length) throw new TerminalCleanupError(failures);
}
