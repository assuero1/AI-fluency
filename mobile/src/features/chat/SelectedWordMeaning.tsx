import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { extractVocabularyCandidates } from '@talkito/contracts';
import { apiRequest } from '@/api/client';
import { useQueryClient } from '@tanstack/react-query';
import { useLearningScope } from '@/auth/learning-session';
import { invalidateLearning } from '@/api/invalidate-learning';
import { AppText as Text } from '@/components/AppText';
import { BottomSheet } from '@/components/BottomSheet';
import { ActionButton } from '@/components/ActionButton';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { colors, radii } from '@/theme/tokens';

type Meaning = { kind: 'new_word' | 'new_sense_of_existing'; existingWordId?: string; displayText: string; translation: string; partOfSpeech: string; existingTranslation?: string };

export function SelectedWordMeaning({ conversationId, messageId, text, language, onChatBubble }: { conversationId: string; messageId: string; text: string; language: string; onChatBubble?: boolean }) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');
  const [meaning, setMeaning] = useState<Meaning | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const words = extractVocabularyCandidates([{ id: messageId, fields: { role: 'user', text } }], [], language);

  async function select(word: string) {
    if (busy) return;
    setSelected(word); setBusy(true); setMeaning(null); setNotice(''); setError('');
    try {
      const result = await apiRequest<{ groups: Meaning[] }>(`/api/conversations/${encodeURIComponent(conversationId)}/vocabulary/selection`, {
        method: 'POST', body: JSON.stringify({ messageId, text: word }),
      });
      const addition = result.groups.find(group => group.kind === 'new_sense_of_existing');
      setMeaning(addition ?? null);
      if (!addition) setNotice(t(result.groups.some(group => group.kind === 'new_word') ? 'ml.chat.newWordLater' : 'ml.chat.knownMeaning'));
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : t('ma.chat.selectionActionError')); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy || !meaning?.existingWordId) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/api/words/${encodeURIComponent(meaning.existingWordId)}/senses`, { method: 'POST', body: JSON.stringify({
        translation: meaning.translation, partOfSpeech: meaning.partOfSpeech, exampleSentence: text,
      }) });
      setMeaning(null); setNotice(t('ml.chat.meaningSaved'));
      if (scope) void invalidateLearning(queryClient, scope, ['words', 'vocabulary']).catch(() => undefined);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : t('ma.chat.selectionActionError')); }
    finally { setBusy(false); }
  }

  return <>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.button}><Text style={[styles.action, onChatBubble && styles.onBubble]}>{t('ml.chat.exploreWord')}</Text></Pressable>
    {open ? <BottomSheet title={t('ml.detail.addMeaning')} busy={busy} onClose={() => setOpen(false)}>
      <View style={styles.words}>{words.map(word => <Pressable accessibilityRole="button" accessibilityState={{ selected: selected === word.text, disabled: busy }} disabled={busy} key={word.id} onPress={() => void select(word.text)} style={styles.word}><Text style={styles.action}>{word.text}</Text></Pressable>)}</View>
      {busy ? <Text>{t('chat.explaining')}</Text> : null}
      {meaning ? <View style={styles.result}><Text>{meaning.displayText}: {meaning.translation}</Text><Text style={styles.muted}>{t('ml.summary.newSense', { translation: meaning.existingTranslation ?? '' })}</Text><ActionButton label={t('ml.detail.saveMeaning')} section="words" onPress={() => void save()} /></View> : null}
      {notice ? <Text accessibilityLiveRegion="polite">{notice}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </BottomSheet> : null}
  </>;
}
const styles = StyleSheet.create({ button: { minHeight: 48, justifyContent: 'center' }, action: { color: colors.chatText, fontSize: 12, fontWeight: '900' }, onBubble: { color: '#FFFFFF' }, words: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, word: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radii.small, backgroundColor: colors.chatSoft }, result: { gap: 12 }, muted: { color: colors.muted }, error: { color: colors.danger } });
