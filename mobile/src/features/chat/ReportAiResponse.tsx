import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import { Alert, Pressable } from 'react-native';
import { AppText } from '@/components/AppText';
import { apiRequest } from '@/api/client';

export function ReportAiResponse({ messageId }: { messageId: string }) {
  const { t } = useUiLanguage();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  async function send(reason: string) {
    setBusy(true);
    try {
      await apiRequest('/api/content-reports', { method: 'POST', body: JSON.stringify({ messageId, reason }) });
      setSent(true);
      Alert.alert(t('ma.chat.reportReceived'), t('ma.chat.reportThanks'));
    } catch (error) {
      Alert.alert(t('ma.chat.reportSendFailed'), error instanceof Error ? error.message : t('ma.chat.reportTry'));
    } finally { setBusy(false); }
  }
  function choose() {
    Alert.alert(t('ma.chat.reportTitle'), t('ma.chat.reportProblem'), [
      { text: t('ma.chat.reportSexual'), onPress: () => void send('sexual') },
      { text: t('ma.chat.reportViolenceDrugs'), onPress: () => Alert.alert(t('ma.chat.reportTitle'), t('ma.chat.reportReason'), [
        { text: t('ma.chat.reportViolence'), onPress: () => void send('violence') },
        { text: t('ma.chat.reportDrugs'), onPress: () => void send('drugs') },
        { text: t('common.cancel'), style: 'cancel' }
      ]) },
      { text: t('ma.chat.reportOther'), onPress: () => void send('other') }
    ]);
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={t('ma.chat.reportLabel')} disabled={busy || sent} onPress={choose} style={{ paddingVertical: 10, alignSelf: 'flex-start' }}><AppText style={{ fontSize: 12, color: '#655F55' }}>{sent ? t('ma.chat.reportSent') : busy ? t('ma.chat.reporting') : t('ma.chat.report')}</AppText></Pressable>;
}
