import { audioCoordinator } from '../audio/AudioCoordinator';

export function prepareSpeechRecognitionAudio() {
  return audioCoordinator.prepareForRecognition();
}
