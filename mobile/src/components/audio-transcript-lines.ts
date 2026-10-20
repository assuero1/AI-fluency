import type { SelectableGestureTarget } from '../features/chat/SelectableMessage';
import type { AudioTranscriptToken } from './audio-transcript-model';

export type AudioTranscriptLineProps = {
  index: number;
  text: string;
  active: boolean;
  tokens?: AudioTranscriptToken[];
  onSeek: (sentenceIndex: number, seconds: number) => void;
  renderGestureTarget: SelectableGestureTarget;
};

// Igualdade customizada ignora identidade de funções: onSeek é estabilizado por
// trampoline no AudioTranscript e o alvo de gesto vem do SelectableMessage da
// mensagem — o comportamento de ambos não muda entre renders da mesma mensagem.
export function transcriptLinePropsEqual(prev: AudioTranscriptLineProps, next: AudioTranscriptLineProps): boolean {
  return prev.index === next.index && prev.text === next.text && prev.active === next.active && prev.tokens === next.tokens;
}
