/** Absolute playback rates. They do not change the generated audio identity. */
export const DEFAULT_AUDIO_RATE = 0.85;
export const AUDIO_RATES = [0.75, DEFAULT_AUDIO_RATE, 1] as const;
export type AudioRate = (typeof AUDIO_RATES)[number];

export function isAudioRate(value: unknown): value is AudioRate {
  return typeof value === 'number' && AUDIO_RATES.some((rate) => rate === value);
}

export function normalizeAudioRate(value: unknown): AudioRate {
  return isAudioRate(value) ? value : DEFAULT_AUDIO_RATE;
}
