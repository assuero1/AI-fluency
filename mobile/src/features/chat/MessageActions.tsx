import { SelectedWordMeaning } from './SelectedWordMeaning';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import * as Clipboard from 'expo-clipboard';

import type { NativeLanguageCode } from '@talkito/contracts';
import { apiRequest } from '@/api/client';
import { colors, radii } from '@/theme/tokens';

type CopyStatus = 'idle' | 'copied' | 'error';

export function MessageActions({
  text,
  sourceLanguage,
  conversationId,
  messageId,
  label,
  translate = true,
  copyEnabled = true,
  onChatBubble = false,
  nativeLanguageCode,
  vocabularyPolicy,
}: {
  vocabularyPolicy?: 'word-count-new-only-v1' | 'legacy';
  text: string;
  sourceLanguage?: string;
  conversationId?: string;
  messageId?: string;
  label: string;
  translate?: boolean;
  copyEnabled?: boolean;
  onChatBubble?: boolean;
  nativeLanguageCode?: NativeLanguageCode;
}) {
  const { t } = useUiLanguage();
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const [translation, setTranslation] = useState<string | null>(null);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
  }, []);

  async function copy() {
    try {
      const copied = await Clipboard.setStringAsync(text);
      setCopyStatus(copied ? 'copied' : 'error');
    } catch {
      setCopyStatus('error');
    }
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => setCopyStatus('idle'), 2200);
  }

  async function toggleTranslation() {
    if (translating) return;
    if (translation) {
      setTranslationOpen((current) => !current);
      return;
    }
    setTranslating(true);
    setTranslationError(false);
    try {
      const result = await apiRequest<{ ok: true; translation: string }>('/api/translate', {
        method: 'POST',
        body: JSON.stringify({ text, sourceLanguage, conversationId, messageId }),
      });
      setTranslation(result.translation);
      setTranslationOpen(true);
    } catch {
      setTranslationError(true);
    } finally {
      setTranslating(false);
    }
  }

  const copyLabel = copyStatus === 'copied' ? t('ma.chat.copied') : copyStatus === 'error' ? t('ma.chat.copyRetry') : label;
  const translationLabel = translation
    ? translationOpen ? t('ma.chat.hideTranslation') : t('ma.chat.showTranslation')
    : translating ? t('ma.chat.translating') : translationError ? t('ma.chat.translateRetry') : t('ma.chat.translate');

  return <View style={styles.wrap}>
    <View style={styles.actions}>
      {conversationId && messageId && vocabularyPolicy !== 'word-count-new-only-v1' ? <SelectedWordMeaning conversationId={conversationId} messageId={messageId} text={text} language={sourceLanguage ?? 'en'} onChatBubble={onChatBubble} /> : null}
      {copyEnabled ? <Pressable accessibilityLabel={copyLabel} accessibilityRole="button" onPress={() => void copy()} style={styles.actionButton}>
        <Text style={styles.action}>{copyStatus === 'copied' ? t('ma.chat.copied') : copyStatus === 'error' ? t('ma.chat.copyTry') : t('ma.chat.copy')}</Text>
      </Pressable> : null}
      {translate ? <Pressable accessibilityRole="button" accessibilityState={{ busy: translating, expanded: translation ? translationOpen : undefined }} disabled={translating} onPress={() => void toggleTranslation()} style={styles.actionButton}>
        <Text style={[styles.action, onChatBubble && styles.actionOnChat]}>{translationLabel}</Text>
      </Pressable> : null}
    </View>
    {translationOpen && translation ? <View accessibilityLiveRegion="polite" style={styles.result}><Text style={styles.language}>{{ 'pt-BR': 'PT', es: 'ES', en: 'EN' }[nativeLanguageCode ?? 'pt-BR']}</Text><Text style={styles.translation}>{translation}</Text></View> : null}
    {copyStatus === 'error' ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>{t('ma.chat.messageCopyFailed')}</Text> : null}
    {translationError ? <Text accessibilityLiveRegion="polite" style={[styles.feedback, onChatBubble && styles.feedbackOnChat]}>{t('ma.chat.messageTranslateFailed')}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: 7 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  actionButton: { minHeight: 48, justifyContent: 'center' },
  action: { color: colors.chatText, fontSize: 12, fontWeight: '900' },
  actionOnChat: { color: '#FFFFFF' },
  result: { flexDirection: 'row', gap: 7, padding: 9, borderRadius: radii.small, backgroundColor: colors.chatSoft },
  language: { color: colors.chatText, fontSize: 11, fontWeight: '900' },
  translation: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 19 },
  feedback: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  feedbackOnChat: { color: '#FFFFFF' },
});
