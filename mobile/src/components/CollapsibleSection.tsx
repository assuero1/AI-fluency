import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { TalkitoIcon } from './TalkitoIcon';
import { colors } from '@/theme/tokens';
export function CollapsibleSection({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return <View style={styles.card}><Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} style={styles.header}><AppText style={styles.title}>{title}</AppText><TalkitoIcon name={open ? 'chevron-down' : 'chevron-right'} color={colors.muted} size={20} /></Pressable>{open ? <View style={styles.content}>{children}</View> : null}</View>;
}
const styles = StyleSheet.create({ card: { borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.surface, overflow: 'hidden' }, header: { minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }, title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600' }, content: { padding: 16, paddingTop: 4, gap: 12 } });
