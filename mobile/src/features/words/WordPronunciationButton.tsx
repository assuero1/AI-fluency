import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { requestCaptionedSpeech } from '@/api/speech';
import { createSegmentedAudioAdapter } from '@/audio/AudioCoordinator';
import { recordFirstPlayingMetric } from '@/audio/playback-metrics';
import { SegmentedSpeechPlayer, type SpeechPlaybackState } from '@/audio/SegmentedSpeechPlayer';
import { useScopedPlaybackRate } from '@/audio/use-playback-rate';
import { getSupabaseClient } from '@/auth/client';
import { useLearningScope } from '@/auth/learning-session';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { wordPronunciationLabel } from './word-pronunciation-contract';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export { wordPronunciationLabel } from './word-pronunciation-contract';

const activePlayers = new Map<string, SegmentedSpeechPlayer>();

type Props = { text: string; languageCode: string; ownerId: string; label?: string };

export function WordPronunciationButton({ text, languageCode, ownerId, label }: Props) {
  const { t, locale } = useUiLanguage();
  const scope = useLearningScope();
  const playbackRate = useScopedPlaybackRate(scope);
  const scopeUserId = scope?.userId;
  const scopeProfileId = scope?.profileId;
  const requestScope = useMemo(() => scopeUserId && scopeProfileId ? { userId: scopeUserId, profileId: scopeProfileId } : null, [scopeProfileId, scopeUserId]);
  const adapter = useMemo(() => createSegmentedAudioAdapter(async () => {
    const session = (await getSupabaseClient().auth.getSession()).data.session;
    if (!session) throw new Error(t('ml.common.sessionExpired'));
    return { Authorization: `Bearer ${session.access_token}` };
  }), [t]);
  const player = useMemo(() => new SegmentedSpeechPlayer({
    text,
    languageCode,
    ownerId,
    adapter,
    request: (segment, signal) => requestCaptionedSpeech({ text: segment, languageCode, scope: requestScope, signal }),
    onFirstPlaying: recordFirstPlayingMetric,
  }), [adapter, languageCode, ownerId, requestScope, text]);
  const [state, setState] = useState<SpeechPlaybackState>(() => player.getSnapshot());

  useEffect(() => {
    activePlayers.set(ownerId, player);
    player.mount();
    const unsubscribe = player.subscribe(setState);
    return () => {
      unsubscribe();
      if (activePlayers.get(ownerId) === player) activePlayers.delete(ownerId);
      void player.dispose();
    };
  }, [ownerId, player]);

  useEffect(() => { player.setRate(playbackRate); }, [playbackRate, player]);

  const busy = state.status === 'loading' || state.status === 'buffering';
  const actionLabel = wordPronunciationLabel(state.status, label ?? t('ml.audio.listenPronunciation'), locale);
  return (
    <View style={styles.wrap}>
      <Pressable accessibilityLabel={actionLabel} accessibilityRole="button" accessibilityState={{ busy }} onPress={() => void player.toggle()} style={[styles.button, state.status === 'error' && styles.errorButton]}>
        <TalkitoIcon name={busy ? 'loader' : state.status === 'playing' ? 'pause' : state.status === 'ended' ? 'rotate-ccw' : 'volume'} size={24} />
        <Text style={styles.label}>{actionLabel}</Text>
      </Pressable>
      {state.status === 'error' ? <Text accessibilityLiveRegion="polite" style={styles.error}>{t('ml.audio.unavailable')}</Text> : null}
    </View>
  );
}

export async function stopWordPronunciation(ownerId: string) {
  await activePlayers.get(ownerId)?.stop();
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 5 },
  button: { minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: colors.lineDeep, borderRadius: radii.medium, backgroundColor: colors.surface },
  errorButton: { borderColor: colors.danger },
  label: { flexShrink: 1, color: colors.text, textAlign: 'center', fontWeight: '900' },
  error: { color: colors.danger, fontSize: 12, lineHeight: 17, fontWeight: '700' },
});
