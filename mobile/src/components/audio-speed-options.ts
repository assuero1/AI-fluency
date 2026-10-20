import type { AudioRate } from '@talkito/contracts';

export const AUDIO_SPEED_OPTIONS: readonly { rate: AudioRate; label: string }[] = [
  { rate: 0.75, label: '0,75× · Lento' },
  { rate: 0.85, label: '0,85× · Aprendizado' },
  { rate: 1, label: '1× · Normal' },
];
