import type { SpeechPlaybackStatus } from '../../audio/SegmentedSpeechPlayer';
import { translateUi, type InterfaceLocale } from '@talkito/contracts';

export function wordPronunciationLabel(status: SpeechPlaybackStatus, label: string, locale: InterfaceLocale = 'pt-BR') {
  if (status === 'loading' || status === 'buffering') return translateUi(locale, 'ml.audio.preparing');
  if (status === 'playing') return translateUi(locale, 'ml.audio.pause');
  if (status === 'paused') return translateUi(locale, 'ml.audio.resume');
  if (status === 'ended') return translateUi(locale, 'ml.audio.replay');
  if (status === 'error') return translateUi(locale, 'ml.audio.retry');
  return label;
}
