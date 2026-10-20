"use client";

import { useSyncExternalStore } from "react";
import { getAudioRate, LEARNING_AUDIO_RATE, setAudioRate, subscribeAudioRate } from "@/lib/learning/audio-policy";
import { useUiLanguage } from './LanguageProvider';

export function useAudioRate() {
  return useSyncExternalStore(subscribeAudioRate, getAudioRate, () => LEARNING_AUDIO_RATE);
}

export function AudioSpeedControl() {
  const { t } = useUiLanguage();
  const rate = useAudioRate();
  return (
    <select aria-label={t('wu.misc.audioSpeed')} className="audio-speed-control" value={rate} onChange={(event) => setAudioRate(Number(event.target.value))}>
      <option value={0.75}>{t('wu.misc.slow')}</option>
      <option value={0.85}>{t('wu.misc.learning')}</option>
      <option value={1}>{t('wu.misc.normal')}</option>
    </select>
  );
}
