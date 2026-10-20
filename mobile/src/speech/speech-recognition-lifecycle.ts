export function createSpeechRecognitionLifecycle(finishRecognition: () => Promise<void>) {
  let restoration: Promise<void> | null = null;

  const lifecycle = {
    begin() {
      restoration = null;
    },
    finish() {
      if (!restoration) restoration = Promise.resolve().then(finishRecognition);
      return restoration;
    },
    stop(abort: () => void) {
      try { abort(); } catch { /* native recognition may already be stopped */ }
      return lifecycle.finish();
    },
  };
  return lifecycle;
}

export function observeSpeechRestoration(restoration: Promise<void>, onError: (error: Error) => void) {
  void restoration.catch((error: unknown) => {
    onError(error instanceof Error ? error : new Error('Não foi possível restaurar o áudio.'));
  });
}
