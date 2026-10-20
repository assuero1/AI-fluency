let speechResultGeneration = 0;

export function invalidateSpeechRecognitionResults() {
  speechResultGeneration += 1;
}

export function createSpeechResultGate() {
  let ownerGeneration: number | null = null;
  return {
    begin() {
      ownerGeneration = ++speechResultGeneration;
    },
    acceptsResult() {
      return ownerGeneration !== null && ownerGeneration === speechResultGeneration;
    },
    invalidate() {
      ownerGeneration = null;
    },
  };
}
