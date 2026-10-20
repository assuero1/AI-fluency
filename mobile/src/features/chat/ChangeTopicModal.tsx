import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { Mascot } from '@/components/Mascot';
import { colors, radii , onSolid } from '@/theme/tokens';
import { interfaceLocaleFor, translateUi, type NativeLanguageCode } from '@talkito/contracts';

export type TopicChange = { title: string; interactionMode: 'conversation' | 'simulation' };

export function ChangeTopicModal({ currentTitle, nativeLanguageCode = 'pt-BR', busy, initialMode, onCancel, onConfirm }: { currentTitle?: string; nativeLanguageCode?: NativeLanguageCode; busy: boolean; initialMode: TopicChange['interactionMode']; onCancel: () => void; onConfirm: (change: TopicChange) => void }) {
  const { t } = useUiLanguage();
  const sessionLocale = interfaceLocaleFor(nativeLanguageCode);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<TopicChange['interactionMode']>(initialMode);

  return (
    <Modal animationType="slide" onRequestClose={onCancel} transparent visible>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <Pressable accessibilityLabel={t('ma.chat.changeClose')} onPress={onCancel} style={StyleSheet.absoluteFill} />
        <ScrollView accessibilityViewIsModal keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ maxHeight: '100%' }} contentContainerStyle={styles.sheet}>
          <Mascot size={42} />
          <Text style={styles.title}>{t('chat.changeTopicQuestion')}</Text>
          <Text style={styles.help}>{t('ma.chat.currentTopic', { topic: currentTitle ?? t('ma.chatStart.freeTitle') })}</Text>
          <Text style={styles.help}>{t('ma.chat.topicChangeDescription')}</Text>
          <Text style={styles.label}>{t('chat.newTopic')}</Text>
          <TextInput accessibilityLabel={t('chat.newTopic')} autoFocus editable={!busy} maxLength={120} onChangeText={setTitle} placeholder={t('chat.topicExample')} placeholderTextColor={colors.subtle} style={styles.input} value={title} />
          <View style={styles.suggestions}>{(['ma.chat.topicTrips', 'ma.chat.topicWork', 'ma.chat.topicDay'] as const).map((key) => { const topic = translateUi(sessionLocale, key); return <Pressable key={key} accessibilityRole="button" disabled={busy} onPress={() => setTitle(topic)} style={styles.suggestion}><Text style={styles.choiceTextSelected}>{topic}</Text></Pressable>; })}</View>
          <Text style={styles.label}>{t('ma.chat.changeMode')}</Text>
          <View accessibilityRole="radiogroup" style={styles.modeRow}>
            <Choice label={t('ma.chatSetup.conversation')} selected={mode === 'conversation'} onPress={() => setMode('conversation')} />
            <Choice label={t('ma.chatSetup.simulation')} selected={mode === 'simulation'} onPress={() => setMode('simulation')} />
          </View>
          <View style={styles.actions}>
            <Pressable disabled={busy} onPress={onCancel} style={styles.secondary}><Text style={styles.secondaryText}>{t('ma.chatSetup.cancel')}</Text></Pressable>
            <Pressable disabled={busy || !title.trim()} onPress={() => onConfirm({ title: title.trim(), interactionMode: mode })} style={[styles.primary, (busy || !title.trim()) && styles.disabled]}><Text style={styles.primaryText}>{busy ? t('ma.chat.changing') : t('ma.chat.confirm')}</Text></Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress} style={[styles.choice, selected && styles.choiceSelected]}><Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{selected ? '●' : '○'} {label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, suggestion: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radii.pill, backgroundColor: colors.brandSoft },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(31, 27, 23, 0.45)' }, sheet: { gap: 13, padding: 22, paddingBottom: 30, borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface }, icon: { fontSize: 28 }, title: { color: colors.text, fontSize: 22, fontWeight: '900' }, help: { color: colors.muted, lineHeight: 21 }, label: { color: colors.text, fontWeight: '900', marginTop: 3 }, input: { minHeight: 52, paddingHorizontal: 14, borderRadius: radii.medium, borderWidth: 2, borderColor: colors.lineDeep, color: colors.text, backgroundColor: '#FFFFFF' }, modeRow: { flexDirection: 'row', gap: 9 }, choice: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, borderWidth: 2, borderColor: colors.line }, choiceSelected: { borderColor: colors.chat, backgroundColor: colors.chatSoft }, choiceText: { color: colors.text, fontWeight: '800' }, choiceTextSelected: { color: colors.chatText }, actions: { flexDirection: 'row', gap: 10, marginTop: 5 }, primary: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.chat }, primaryText: { color: onSolid.chat, fontWeight: '900' }, secondary: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, borderWidth: 2, borderColor: colors.chat }, secondaryText: { color: colors.chatText, fontWeight: '900' }, disabled: { opacity: 0.45 },
});
