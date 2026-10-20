import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { apiRequest } from '@/api/client';
import { colors, radii } from '@/theme/tokens';
import { buildSelectionExplanation } from './selection-contract';
import { MessageActions } from './MessageActions';

type Explanation = { translation: string; grammar: string; usage: string; example: string };

export function MessageLearningTools({ conversationId, messageId, text, languageCode, context, selectedText = '', copyLabel = undefined, onAsk }: { conversationId?: string; messageId?: string; text: string; languageCode: string; context: string; selectedText?: string; copyLabel?: string; onAsk?: (selectedText: string) => void }) {
  const { t } = useUiLanguage();
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function explain() {
    if (!selectedText) return;
    if (explanation) { setExplanation(null); return; }
    setPending(true); setError(null);
    try {
      const payload = buildSelectionExplanation(selectedText, context, languageCode);
      if (!payload) throw new Error(t('ma.chat.selectionInvalid'));
      const data = await apiRequest<{ ok: true; explanation: Explanation }>('/api/explain-selection', { method: 'POST', body: JSON.stringify({ ...payload, conversationId, messageId }) });
      setExplanation(data.explanation);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : t('ma.chat.selectionActionError')); }
    finally { setPending(false); }
  }

  return <View style={styles.wrap}>
    <MessageActions conversationId={conversationId} messageId={messageId} label={copyLabel ?? t('ma.chat.copyMessage')} sourceLanguage={languageCode} text={text} />
    {onAsk ? <Pressable accessibilityRole="button" onPress={() => onAsk(selectedText || text)} style={styles.explainButton}><Text style={styles.action}>{t('ma.chat.askTalkito')}</Text></Pressable> : null}
    {selectedText ? <Text style={styles.selection}>{t('ma.chat.selectionFragment', { text: selectedText })}</Text> : null}
    {selectedText && !onAsk ? <Pressable disabled={pending} onPress={() => void explain()} style={styles.explainButton}><Text style={styles.action}>{pending ? t('chat.explaining') : explanation ? t('ma.chat.explainHide') : t('ma.chat.explainFragment')}</Text></Pressable> : null}
    {explanation ? <View style={styles.explanation}><Line label={t('ma.chat.selectionLabelTranslation')} text={explanation.translation} /><Line label={t('ma.chat.selectionLabelGrammar')} text={explanation.grammar} /><Line label={t('ma.chat.selectionLabelUsage')} text={explanation.usage} />{explanation.example ? <Line label={t('ma.chat.selectionLabelExample')} text={explanation.example} /> : null}</View> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>;
}

function Line({ label, text }: { label: string; text: string }) { return <Text style={styles.copy}><Text style={styles.bold}>{label}: </Text>{text}</Text>; }
const styles = StyleSheet.create({ wrap: { gap: 8, marginTop: 5 }, selection: { color: colors.muted, fontSize: 12, fontStyle: 'italic' }, explainButton: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' }, action: { color: colors.chatText, fontSize: 12, fontWeight: '900' }, copy: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 19 }, explanation: { gap: 7, padding: 10, borderRadius: radii.small, backgroundColor: colors.sunSoft }, bold: { fontWeight: '900' }, error: { color: colors.danger, fontSize: 12, fontWeight: '700' } });
