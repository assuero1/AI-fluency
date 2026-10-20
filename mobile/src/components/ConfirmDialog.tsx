import { useRef, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, Modal, StyleSheet, useWindowDimensions, View, type Pressable } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { SectionTone } from '@talkito/contracts';
import { colors, radii, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { ActionButton, type ActionButtonVariant } from './ActionButton';
import { TalkitoIcon, type TalkitoIconName } from './TalkitoIcon';

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  disabled?: boolean;
  errorMessage?: string;
  confirmVariant?: Extract<ActionButtonVariant, 'primary' | 'danger'>;
  section?: SectionTone;
  icon?: TalkitoIconName;
  children?: ReactNode;
};

export function ConfirmDialog({
  visible,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  busy = false,
  disabled = false,
  errorMessage,
  confirmVariant = 'danger',
  section = 'brand',
  icon,
  children,
}: ConfirmDialogProps) {
  const cancelRef = useRef<React.ElementRef<typeof Pressable>>(null);
  const { width } = useWindowDimensions();
  const stacked = width <= 520;

  function focusSafeAction() {
    requestAnimationFrame(() => {
      const node = findNodeHandle(cancelRef.current);
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    });
  }

  return (
    <Modal
      animationType="fade"
      onRequestClose={busy ? undefined : onCancel}
      onShow={focusSafeAction}
      statusBarTranslucent
      transparent
      visible={visible}>
      <SafeAreaView edges={['top', 'bottom']} style={styles.backdrop}>
        <View
          accessibilityLabel={`${title}. ${description}`}
          accessibilityRole="alert"
          accessibilityViewIsModal
          style={styles.dialog}>
          {icon ? <TalkitoIcon name={icon} size={28} /> : null}
          <Text accessibilityRole="header" allowFontScaling style={styles.title}>{title}</Text>
          <Text allowFontScaling style={styles.description}>{description}</Text>
          {children}
          {errorMessage ? <Text accessibilityLiveRegion="polite" accessibilityRole="alert" allowFontScaling style={styles.error}>{errorMessage}</Text> : null}
          <View style={[styles.actions, stacked && styles.stackedActions]}>
            <View style={[styles.cancelAction, stacked && styles.stackedAction]}>
              <ActionButton
                compact
                disabled={busy}
                fullWidth
                label={cancelLabel}
                onPress={onCancel}
                ref={cancelRef}
                section={section}
                variant="outline"
              />
            </View>
            <View style={[styles.confirmAction, stacked && styles.stackedAction]}>
              <ActionButton
                busy={busy}
                busyLabel={confirmLabel}
                compact
                disabled={disabled}
                fullWidth
                label={confirmLabel}
                onPress={onConfirm}
                section={section}
                variant={confirmVariant}
              />
            </View>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', padding: spacing[5], backgroundColor: 'rgba(31,31,31,0.42)' },
  dialog: { width: '100%', maxWidth: 430, alignSelf: 'center', gap: 14, padding: spacing[6], borderRadius: radii.large, backgroundColor: colors.surface, shadowColor: '#1F1910', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.08, shadowRadius: 28, elevation: 12 },
  title: { color: colors.text, fontFamily: fontFamilies.extrabold, fontSize: typeScale.sectionTitle, lineHeight: 26 },
  description: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: typeScale.meta, lineHeight: 20 },
  error: { color: colors.dangerText, fontFamily: fontFamilies.bold, fontSize: typeScale.meta, lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  stackedActions: { flexDirection: 'column' },
  cancelAction: { flexGrow: 1, flexBasis: 0 },
  confirmAction: { flexGrow: 1.2, flexBasis: 0 },
  stackedAction: { width: '100%', flexGrow: 0, flexBasis: 'auto' },
});
