import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { ActionButton } from '@/components/ActionButton';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { buildConversationStart, ConfirmedConversationStart, ConversationStartDraft, InteractionMode, validateConversationGoal, validatePracticeWordCount } from '@/features/home/contract';
import { colors, radii } from '@/theme/tokens';

export function ConversationSetupModal({ availablePracticeWords, busy, draft, error, onCancel, onConfirm }: {
  availablePracticeWords: number;
  busy: boolean;
  draft: ConversationStartDraft;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (input: ConfirmedConversationStart) => void;
}) {
  const { t } = useUiLanguage();
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('conversation');
  const [goalEnabled, setGoalEnabled] = useState(false);
  const [goalInput, setGoalInput] = useState('');
  const [goalTouched, setGoalTouched] = useState(false);
  const [practiceWordsEnabled, setPracticeWordsEnabled] = useState(false);
  const [practiceWordCount, setPracticeWordCount] = useState('');
  const [practiceWordsTouched, setPracticeWordsTouched] = useState(false);

  const freeConversation = draft.mode === 'free_conversation';
  const goal = validateConversationGoal(goalEnabled, goalInput);
  const practiceWords = validatePracticeWordCount(practiceWordsEnabled, practiceWordCount, availablePracticeWords);

  function confirm() {
    setGoalTouched(true);
    setPracticeWordsTouched(true);
    if (!goal.valid || !practiceWords.valid) return;
    onConfirm(buildConversationStart(draft, interactionMode, goalEnabled, goalInput, {
      enabled: practiceWordsEnabled,
      input: practiceWordCount,
      available: availablePracticeWords,
    }));
  }

  return (
    <Modal animationType="slide" onRequestClose={() => !busy && onCancel()} transparent visible>
      <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}>
        <ScrollView automaticallyAdjustKeyboardInsets accessibilityViewIsModal keyboardShouldPersistTaps="handled" style={{ maxHeight: '90%' }} contentContainerStyle={styles.card}>
          <View style={styles.titleRow}><TalkitoIcon name="listening-bubble" size={48} /><View style={styles.flex}><Text style={styles.title}>{t('ma.chatSetup.title')}</Text><Text style={styles.subtitle}>{t('ma.chatSetup.topic', { topic: draft.title || t('ma.chatStart.freeTitle') })}</Text></View></View>
          <View style={styles.section}>
            <Text style={styles.label}>{t('ma.chat.changeMode')}</Text>
            <View style={styles.modeRow}>
              <ModeButton description={t('ma.chatSetup.conversationDescription')} disabled={busy} icon="listening-bubble" label={t('ma.chatSetup.conversation')} onPress={() => setInteractionMode('conversation')} selected={interactionMode === 'conversation'} />
              <ModeButton description={t('ma.chatSetup.simulationDescription')} disabled={busy || freeConversation} icon="users" label={t('ma.chatSetup.simulation')} onPress={() => setInteractionMode('simulation')} selected={interactionMode === 'simulation'} />
            </View>
            {freeConversation ? <Text style={styles.helper}>{t('ma.chatSetup.freeMode')}</Text> : null}
          </View>
          <View style={styles.goalHeader}><TalkitoIcon name="target" size={36} /><View style={styles.flex}><Text style={styles.label}>{t('ma.chatSetup.setGoal')}</Text><Text style={styles.helper}>{t('ma.chatSetup.goalDescription')}</Text></View><Switch accessibilityLabel={t('ma.chatSetup.setGoal')} disabled={busy} onValueChange={(value) => { setGoalEnabled(value); setGoalTouched(false); }} thumbColor="#FFFFFF" trackColor={{ false: '#CFC8BE', true: colors.brand }} value={goalEnabled} /></View>
          {goalEnabled ? <TextInput accessibilityLabel={t('ma.chatSetup.messageGoal')} keyboardType="number-pad" maxLength={2} onBlur={() => setGoalTouched(true)} onChangeText={(value) => { setGoalInput(value.replace(/\D/g, '')); setGoalTouched(false); }} placeholder={t('ma.chatSetup.range')} style={styles.input} value={goalInput} /> : null}
          {goalEnabled && goalTouched && !goal.valid ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{t('ma.chatSetup.rangeError')}</Text> : null}
          <View style={styles.goalHeader}><TalkitoIcon name="book-open" size={36} /><View style={styles.flex}><Text style={styles.label}>{t('ma.chatSetup.addWords')}</Text><Text style={styles.helper}>{t('ma.chatSetup.availableWords', { count: availablePracticeWords })}</Text></View><Switch accessibilityLabel={t('ma.chatSetup.addWords')} disabled={busy || availablePracticeWords === 0} onValueChange={(value) => { setPracticeWordsEnabled(value); setPracticeWordsTouched(false); if (value && !practiceWordCount) setPracticeWordCount(String(Math.min(3, availablePracticeWords))); }} thumbColor="#FFFFFF" trackColor={{ false: '#CFC8BE', true: colors.words }} value={practiceWordsEnabled} /></View>
          {practiceWordsEnabled ? <TextInput accessibilityLabel={t('ma.chatSetup.wordCount')} keyboardType="number-pad" maxLength={String(Math.max(1, availablePracticeWords)).length} onBlur={() => setPracticeWordsTouched(true)} onChangeText={(value) => { setPracticeWordCount(value.replace(/\D/g, '')); setPracticeWordsTouched(false); }} placeholder={t('ma.chatSetup.wordRange', { count: availablePracticeWords })} style={styles.input} value={practiceWordCount} /> : null}
          {practiceWordsEnabled && practiceWordsTouched && !practiceWords.valid ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{t('ma.chatSetup.wordRangeError', { count: availablePracticeWords })}</Text> : null}
          {error ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text> : null}
          <View style={styles.actions}><ActionButton compact disabled={busy} label={t('ma.chatSetup.cancel')} onPress={onCancel} style={styles.action} variant="outline" /><ActionButton busy={busy} busyLabel={t('ma.chatSetup.preparing')} compact disabled={!goal.valid || !practiceWords.valid} label={t('ma.chatSetup.begin')} onPress={confirm} style={styles.confirmAction} /></View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ModeButton({ label, description, icon, selected, disabled, onPress }: { label: string; description: string; icon: 'listening-bubble' | 'users'; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress} style={[styles.mode, selected && styles.selectedMode, disabled && styles.disabled]}><TalkitoIcon name={icon} size={42} /><Text style={styles.modeTitle}>{label}</Text><Text style={styles.modeDescription}>{description}</Text></Pressable>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(29, 24, 18, 0.48)' },
  card: { gap: 18, padding: 22, paddingBottom: 30, backgroundColor: colors.background, borderTopLeftRadius: 26, borderTopRightRadius: 26 }, titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: colors.text, fontSize: 23, fontWeight: '900' },
  subtitle: { color: colors.muted, marginTop: 4 },
  section: { gap: 10 }, label: { color: colors.text, fontSize: 15, fontWeight: '900' }, helper: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  modeRow: { flexDirection: 'row', gap: 10 }, mode: { flex: 1, minHeight: 130, gap: 6, padding: 14, borderRadius: radii.medium, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface }, selectedMode: { borderColor: colors.brand, backgroundColor: colors.brandSoft }, modeTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, modeDescription: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  goalHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 }, flex: { flex: 1 }, input: { minHeight: 50, paddingHorizontal: 14, color: colors.text, fontSize: 17, fontWeight: '800', borderWidth: 2, borderColor: colors.lineDeep, borderRadius: radii.medium, backgroundColor: colors.surface }, error: { padding: 10, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 10 }, action: { flex: 1 }, confirmAction: { flex: 1.4 }, disabled: { opacity: 0.45 },
});
