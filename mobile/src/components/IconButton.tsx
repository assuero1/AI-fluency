import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { TalkitoIcon, type TalkitoIconName } from './TalkitoIcon';
import { colors } from '@/theme/tokens';
export function IconButton({ name, label, onPress, disabled, style }: { name: TalkitoIconName; label: string; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, pressed && styles.pressed, disabled && styles.disabled, style]}><TalkitoIcon name={name} color={colors.brandText} size={22} /></Pressable>;
}
const styles = StyleSheet.create({ button: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, pressed: { backgroundColor: colors.brandSoft }, disabled: { opacity: .45 } });
