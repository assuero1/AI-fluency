import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getActiveSpeechPlayer, getActiveSpeechSnapshot, subscribeActiveSpeech } from '@/audio/SegmentedSpeechPlayer';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { colors } from '@/theme/tokens';

export function ActiveChatAudio({ visibleIds, messageIds, onLocate }: { visibleIds: Set<string>; messageIds: Set<string>; onLocate: (id: string) => void }) {
  const { t } = useUiLanguage();
  const state = useSyncExternalStore(subscribeActiveSpeech, getActiveSpeechSnapshot, () => null);
  const player = getActiveSpeechPlayer();
  const owner = player?.getOwnerId() ?? '';
  const id = owner.replace(/^message-audio:/, '');
  if (!state || !player || !owner.startsWith('message-audio:') || !messageIds.has(id) || visibleIds.has(id) || ['idle', 'ended', 'error'].includes(state.status)) return null;
  const active = ['playing', 'loading', 'buffering'].includes(state.status);
  return <View style={styles.bar}><Pressable accessibilityRole="button" accessibilityLabel={t('ma.chat.audioLocate')} onPress={() => onLocate(id)} style={styles.copy}><AppText style={styles.title}>{active ? t('ma.chat.audioPlaying') : t('ma.chat.audioPaused')}</AppText><AppText style={styles.detail}>{t('ma.chat.audioSentence', { count: state.sentenceIndex + 1 })}</AppText></Pressable><IconButton label={active ? t('ma.chat.audioPause') : t('ma.chat.audioResume')} name={active ? 'pause' : 'play'} onPress={() => void player.toggle()} /></View>;
}
const styles = StyleSheet.create({ bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, backgroundColor: colors.brandSoft, borderTopWidth: 1, borderTopColor: colors.line }, copy: { flex: 1, minHeight: 56, justifyContent: 'center', gap: 3 }, title: { color: colors.brandText, fontSize: 14, fontWeight: '700' }, detail: { color: colors.muted, fontSize: 12 } });
