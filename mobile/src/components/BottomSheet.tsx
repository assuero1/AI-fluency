import { useUiLanguage } from '@/i18n/LanguageProvider';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { colors } from '@/theme/tokens';
export function BottomSheet({ title, onClose, busy = false, children }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode }) {
  const { t } = useUiLanguage();
  const insets = useSafeAreaInsets();
  return <Modal transparent visible animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
    <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('ma.common.closePanel')} disabled={busy} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={styles.header}><AppText accessibilityRole="header" style={styles.title}>{title}</AppText><IconButton name="close-x" label={t('ma.common.closePanel')} disabled={busy} onPress={onClose} /></View>
        <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>{children}</ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
const styles = StyleSheet.create({ overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,35,26,0.42)' }, sheet: { maxHeight: '92%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface }, header: { paddingLeft: 20, paddingRight: 8, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.line }, title: { flex: 1, color: colors.text, fontSize: 21, fontWeight: '700' }, content: { padding: 20, gap: 14 } });
