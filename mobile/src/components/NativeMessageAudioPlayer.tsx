import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { splitIntoSentences, type AudioRate } from '@talkito/contracts';

import { MessageAudioSessionContext } from '@/audio/MessageAudioSessionProvider';
import { requestCaptionedSpeech } from '@/api/speech';
import { createSegmentedAudioAdapter } from '@/audio/AudioCoordinator';
import { savePlaybackRate, type PlaybackRateScope } from '@/audio/audio-state';
import { recordFirstPlayingMetric } from '@/audio/playback-metrics';
import { SegmentedSpeechPlayer, type SpeechPlaybackState } from '@/audio/SegmentedSpeechPlayer';
import { useScopedPlaybackRate } from '@/audio/use-playback-rate';
import { getSupabaseClient } from '@/auth/client';
import { useLearningScope } from '@/auth/learning-session';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';

import { AudioSpeedControl } from './AudioSpeedControl';
import { AudioTranscript } from './AudioTranscript';
import { createAudioTranscriptModel, createAudioVisualObserver, createMessageAudioIdentity, resolveAudioSkip } from './audio-transcript-model';

type Props = {
  id: string;
  text: string;
  languageCode: string;
  label?: string;
  preload?: boolean;
  autoPlay?: boolean;
  showTranscript?: boolean;
  renderTools?: () => ReactNode;
};
export function NativeMessageAudioPlayer({ id, text, languageCode, label, autoPlay, preload = false, showTranscript, renderTools }: Props) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const identity = createMessageAudioIdentity({ id, text, languageCode, scope });
  return <NativeMessageAudioController autoPlay={autoPlay} key={identity} id={id} label={label ?? t('ma.chat.audioListen')} languageCode={languageCode} preload={preload} renderTools={renderTools} scope={scope} showTranscript={showTranscript} text={text} />;
}

function NativeMessageAudioController({ id, text, languageCode, label, preload, autoPlay, showTranscript, renderTools, scope }: Props & { scope: PlaybackRateScope | null }) {
  const { t } = useUiLanguage();
  const ownerId = `message-audio:${id}`;
  const playbackRate = useScopedPlaybackRate(scope);
  const scopeUserId = scope?.userId;
  const scopeProfileId = scope?.profileId;
  const requestScope = useMemo(() => scopeUserId && scopeProfileId ? { userId: scopeUserId, profileId: scopeProfileId } : null, [scopeProfileId, scopeUserId]);
  const adapter = useMemo(() => createSegmentedAudioAdapter(async () => {
    const session = (await getSupabaseClient().auth.getSession()).data.session;
    if (!session) throw new Error(t('ma.audio.sessionExpired'));
    return { Authorization: `Bearer ${session.access_token}` };
  }), [t]);
  const audioSession = useContext(MessageAudioSessionContext);
  const identity = createMessageAudioIdentity({ id, text, languageCode, scope });
  const player = useMemo(() => { const create = () => new SegmentedSpeechPlayer({
    text,
    languageCode,
    ownerId,
    adapter,
    request: (segment, signal) => requestCaptionedSpeech({ text: segment, languageCode, scope: requestScope, signal }),
    onFirstPlaying: recordFirstPlayingMetric,
  }); return audioSession ? audioSession.get(identity, create) : create(); }, [adapter, audioSession, identity, languageCode, ownerId, requestScope, text]);
  const playerText = player.sentences.join(' ');
  const [state, setState] = useState<SpeechPlaybackState>(() => player.getSnapshot());
  const visualObserver = useMemo(() => createAudioVisualObserver(playerText, player.getSnapshot()), [player, playerText]);

  useEffect(() => {
    const unbind = audioSession?.bind(identity);
    player.mount();
    const unsubscribe = player.subscribe((next) => {
      visualObserver.accept(next, setState);
    });
    return () => { unsubscribe(); unbind?.(); if (!audioSession) void player.dispose(); };
  }, [audioSession, identity, player, visualObserver]);

  useEffect(() => {
    if (preload) void player.preload();
    else void player.cancelPreload();
    return () => { void player.cancelPreload(); };
  }, [player, preload]);

  useEffect(() => { if (autoPlay) void player.playAutomaticallyOnce(); }, [autoPlay, player]);

  useEffect(() => { player.setRate(playbackRate); }, [playbackRate, player]);

  function changeRate(rate: AudioRate) {
    player.setRate(rate);
    void savePlaybackRate(rate, scope).catch(() => undefined);
  }

  function skip(delta: -1 | 1) {
    const target = resolveAudioSkip(text, visualObserver.getLatest(), delta);
    if (target) void player.seek(target.sentenceIndex, target.seconds);
  }

  const transcript = useMemo(() => createAudioTranscriptModel(text, state), [state, text]);
  const sentenceCount = useMemo(() => splitIntoSentences(text).length, [text]);
  const busy = state.status === 'loading' || state.status === 'buffering';
  const skipDisabled = busy || (!transcript.hasWordTiming && sentenceCount < 2);
  const playLabel = busy ? t('ma.audio.pauseLoading') : state.status === 'playing' ? t('ma.audio.pause') : state.status === 'paused' ? t('ma.audio.resume') : state.status === 'ended' ? t('ma.audio.replay') : state.status === 'error' ? t('ma.audio.retry') : label;
  return (
    <View style={styles.wrap}>
      {showTranscript === false && state.status !== 'error' ? <Text accessibilityLabel={t('chat.aiAudioOnly')} importantForAccessibility="yes" style={styles.visuallyHidden}>{t('chat.aiAudioOnly')}</Text> : null}
      {showTranscript !== undefined ? <AudioTranscript onSeek={(sentenceIndex, seconds) => void player.seek(sentenceIndex, seconds)} renderTools={renderTools} showTranscript={showTranscript || state.status === 'error'} state={state} text={text} /> : null}
      {state.status === 'error' ? <Text accessibilityLiveRegion="polite" style={styles.error}>{t('ma.chat.audioUnavailable')}</Text> : null}
      <View style={styles.controls}>
        <Pressable accessibilityLabel={playLabel} accessibilityRole="button" accessibilityState={{ busy }} disabled={!sentenceCount} hitSlop={2} onPress={() => void player.toggle()} style={[styles.iconButton, state.status === 'error' && styles.errorButton]}>{busy ? <TalkitoIcon name="loader" size={20} /> : <TalkitoIcon name={state.status === 'playing' ? 'pause' : state.status === 'ended' ? 'rotate-ccw' : 'volume'} size={24} />}</Pressable>
        <Pressable accessibilityLabel={t(transcript.hasWordTiming ? 'ma.audio.backWords' : 'ma.audio.backSentence')} accessibilityRole="button" accessibilityState={{ disabled: skipDisabled }} disabled={skipDisabled} hitSlop={2} onPress={() => skip(-1)} style={[styles.iconButton, skipDisabled && styles.disabled]}><TalkitoIcon name="skip-back" size={20} /></Pressable>
        <Pressable accessibilityLabel={t(transcript.hasWordTiming ? 'ma.audio.forwardWords' : 'ma.audio.forwardSentence')} accessibilityRole="button" accessibilityState={{ disabled: skipDisabled }} disabled={skipDisabled} hitSlop={2} onPress={() => skip(1)} style={[styles.iconButton, skipDisabled && styles.disabled]}><TalkitoIcon name="skip-forward" size={20} /></Pressable>
        <AudioSpeedControl onChange={changeRate} value={playbackRate} />
      </View>
      <View accessibilityRole="progressbar" accessibilityLabel={t('ma.chat.audioProgress')} accessibilityValue={{ min: 0, max: 100, now: state.duration > 0 ? Math.round(state.currentTime / state.duration * 100) : 0 }} style={styles.progress}><View style={[styles.progressFill, { width: `${state.duration > 0 ? Math.min(100, Math.max(0, state.currentTime / state.duration * 100)) : 0}%` }]} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  progress: { height: 3, backgroundColor: colors.brandSoft, borderRadius: 2, overflow: 'hidden' }, progressFill: { height: 3, backgroundColor: colors.brand },
  wrap: { gap: 8 },
  controls: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 8 },
  iconButton: { width: 48, height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface },
  errorButton: { borderColor: colors.danger },
  disabled: { opacity: 0.4 },
  error: { marginTop: 4, color: colors.danger, fontSize: 12, lineHeight: 17, fontWeight: '700' },
  visuallyHidden: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
