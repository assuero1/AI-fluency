import { ReportAiResponse } from './ReportAiResponse';
import { KeyboardViewport } from '@/components/KeyboardViewport';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/IconButton';
import { Mascot } from '@/components/Mascot';
import { fontFamilies } from '@/theme/typography';
import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { type PendingChatRequest, resolvePendingChatRequest } from '@/features/chat/contract';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { interfaceLocaleFor, translateUi, type NativeLanguageCode } from '@talkito/contracts';
import { createTeacherRequestController } from '@/features/chat/teacher-request';
import { colors, onSolid, radii } from '@/theme/tokens';

type TeacherMessage = { id: string; fields: { role: 'user' | 'assistant' | 'system'; text: string; created_at: string } };
export type TeacherPanelHandle = { cancelAndWait: () => Promise<void> };
type TeacherPanelProps = { question?: { id: number; text: string } | null; conversationId: string; topicTitle: string; nativeLanguageCode?: NativeLanguageCode; visible: boolean; onClose: () => void; onBusyChange?: (busy: boolean) => void; onResponse?: () => void; readOnly?: boolean };

export const TeacherPanel = forwardRef<TeacherPanelHandle, TeacherPanelProps>(function TeacherPanel({ question, conversationId, topicTitle, nativeLanguageCode = 'pt-BR', visible, onClose, onBusyChange, onResponse, readOnly = false }, ref) {
  const { t } = useUiLanguage();
  const sessionLocale = interfaceLocaleFor(nativeLanguageCode);
  const scope = useLearningScope();
  const query = useQuery({ ...learningQueryOptions(scope, (activeScope) => learningKeys.teacher(activeScope, conversationId), ({ signal }) => apiRequest<{ ok: true; messages: TeacherMessage[] }>(`/api/conversations/${encodeURIComponent(conversationId)}/teacher/messages`, { signal })), enabled: visible && Boolean(scope) });
  const [messages, setMessages] = useState<TeacherMessage[] | null>(null);
  const [text, setText] = useState('');
  useEffect(() => { if (question) setText(question.text); }, [question]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const pendingSendRef = useRef<PendingChatRequest | null>(null);
  const [requests] = useState(createTeacherRequestController);
  const visibleMessages = messages ?? query.data?.messages ?? [];
  useEffect(() => { if (visibleMessages.length) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80); }, [visibleMessages.length]);
  useImperativeHandle(ref, () => ({ cancelAndWait: requests.cancelAndWait }), [requests]);
  useEffect(() => () => { void requests.cancelAndWait(); }, [requests]);
  useEffect(() => { if (readOnly) void requests.cancelAndWait(); }, [readOnly, requests]);

  async function send() {
    const clean = text.trim();
    if (!clean || busy || readOnly) return;
    const activeRequest = requests.begin();
    if (!activeRequest) return;
    setBusy(true); setError(null); setText('');
    onBusyChange?.(true);
    const request = resolvePendingChatRequest(clean, pendingSendRef.current);
    pendingSendRef.current = request;
    try {
      const data = await apiRequest<{ ok: true; userMessage: TeacherMessage; assistantMessage: TeacherMessage }>(`/api/conversations/${encodeURIComponent(conversationId)}/teacher/messages`, { method: 'POST', body: JSON.stringify({ text: request.text, clientRequestId: request.clientRequestId }), signal: activeRequest.signal });
      pendingSendRef.current = null;
      onResponse?.();
      setMessages((current) => [...(current ?? query.data?.messages ?? []), data.userMessage, data.assistantMessage]);
      const refreshed = await query.refetch();
      if (refreshed.isSuccess) setMessages(null);
    } catch (requestError) {
      if (!activeRequest.signal.aborted) { setText(clean); setError(requestError instanceof Error ? requestError.message : t('ma.chat.teacherSendFailed')); }
    } finally {
      requests.finish(activeRequest);
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  function closeIfIdle() {
    // The panel stays mounted: hiding it preserves the pending request and answer.
    onClose();
  }

  return <Modal transparent animationType="slide" onRequestClose={closeIfIdle} visible={visible}>
    <View style={styles.overlay}><Pressable accessibilityLabel={t('ma.chat.teacherBack')} onPress={closeIfIdle} style={StyleSheet.absoluteFill} /><SafeAreaView edges={expanded ? ['top', 'bottom'] : ['bottom']} style={[styles.safe, expanded && { maxHeight: '100%', borderTopLeftRadius: 0, borderTopRightRadius: 0 }]}>
      <KeyboardViewport behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <View style={styles.header}><Mascot size={46} role="professor" /><View style={styles.flex}><Text style={styles.title}>{t('ma.chat.teacherHelp')}</Text><Text numberOfLines={1} style={styles.subtitle}>{t('ma.chat.teacherAbout', { topic: topicTitle })}</Text></View><IconButton label={t(expanded ? 'ma.chat.teacherCollapse' : 'ma.chat.teacherExpand')} name={expanded ? 'chevron-down' : 'layers'} onPress={() => setExpanded((value) => !value)} /><Pressable accessibilityRole="button" accessibilityLabel={t('ma.chat.teacherBack')} onPress={closeIfIdle} style={styles.close}><Text style={styles.closeText}>×</Text></Pressable></View>
        <Text style={styles.notice}>{readOnly ? t('ma.chat.teacherReadOnly') : t('ma.chat.teacherNotice')}</Text>
        <ScrollView contentContainerStyle={styles.messages} keyboardDismissMode="on-drag" ref={scrollRef}>
          {query.isLoading ? <ActivityIndicator color={colors.chat} /> : null}
          {query.error ? <Text style={styles.error}>{query.error.message}</Text> : null}
          {!query.isLoading && !visibleMessages.length ? <View style={styles.empty}><Text style={styles.emptyTitle}>{t('ma.chat.teacherAsk')}</Text><Text style={styles.subtitle}>{t('ma.chat.teacherDescription')}</Text>{!readOnly ? (['ma.chat.teacherPrompt1', 'ma.chat.teacherPrompt2', 'ma.chat.teacherPrompt3'] as const).map((key) => { const prompt = translateUi(sessionLocale, key); return <Pressable key={key} accessibilityRole="button" onPress={() => setText(prompt)} style={styles.prompt}><Text style={styles.promptText}>{prompt}</Text></Pressable>; }) : null}</View> : null}
          {visibleMessages.map((item) => item.fields.role === 'assistant' ? <View key={item.id} style={styles.teacherRow}><Mascot size={34} role="professor" /><View style={styles.teacherBubble}><Text style={styles.message}>{item.fields.text}</Text><ReportAiResponse messageId={item.id} /></View></View> : item.fields.role === 'user' ? <View key={item.id} style={styles.userBubble}><Text style={styles.userMessage}>{item.fields.text}</Text></View> : null)}
          {busy ? <View style={styles.teacherRow}><ActivityIndicator color={colors.chat} /><Text style={styles.subtitle}>{t('ma.chat.teacherResponding')}</Text></View> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
        {!readOnly ? <View style={styles.composer}><TextInput accessibilityLabel={t('ma.chat.teacherInput')} editable={!busy} maxLength={1200} multiline onChangeText={setText} placeholder={t('ma.chat.teacherPlaceholder')} placeholderTextColor={colors.subtle} style={styles.input} value={text} /><Pressable accessibilityLabel={t('ma.chat.teacherSend')} accessibilityRole="button" disabled={busy || !text.trim()} onPress={() => void send()} style={[styles.send, (!text.trim() || busy) && styles.disabled]}><Text style={styles.sendText}>➤</Text></Pressable></View> : null}
      </KeyboardViewport>
    </SafeAreaView></View>
  </Modal>;
});

const styles = StyleSheet.create({ prompt: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignSelf: 'stretch' }, promptText: { color: colors.brandText, textAlign: 'center', fontSize: 14 }, overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,35,26,0.42)' }, safe: { flex: 1, maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', backgroundColor: colors.background }, flex: { flex: 1 }, header: { minHeight: 76, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, teacherIcon: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: colors.brandSoft }, teacherEmoji: { fontSize: 23 }, title: { color: colors.text, fontSize: 19, fontWeight: '900' }, subtitle: { color: colors.muted, lineHeight: 19, textAlign: 'center' }, close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }, closeText: { color: colors.muted, fontSize: 32 }, notice: { padding: 10, color: colors.brandText, backgroundColor: colors.brandSoft, fontSize: 12, textAlign: 'center', fontWeight: '700' }, messages: { padding: 16, gap: 13 }, empty: { padding: 32, alignItems: 'center', gap: 8 }, emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, teacherRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, miniIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.brandSoft }, teacherBubble: { maxWidth: '84%', padding: 13, borderRadius: radii.large, borderTopLeftRadius: 5, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, message: { color: colors.text, fontSize: 15, lineHeight: 22 }, userBubble: { maxWidth: '84%', alignSelf: 'flex-end', padding: 13, borderRadius: radii.large, borderTopRightRadius: 5, backgroundColor: colors.chat }, userMessage: { color: onSolid.chat, fontSize: 15, lineHeight: 22, fontWeight: '700' }, error: { padding: 12, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small, fontWeight: '700' }, composer: { padding: 10, flexDirection: 'row', alignItems: 'flex-end', gap: 8, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line }, input: { fontFamily: fontFamilies.medium, flex: 1, minHeight: 48, maxHeight: 120, paddingHorizontal: 13, paddingVertical: 11, color: colors.text, fontSize: 15, borderWidth: 2, borderColor: colors.lineDeep, borderRadius: radii.large, textAlignVertical: 'top' }, send: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.chat }, sendText: { color: onSolid.chat, fontSize: 21, fontWeight: '900' }, disabled: { opacity: 0.4 } });
