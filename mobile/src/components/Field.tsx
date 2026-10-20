import { useState } from 'react';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { AppText } from './AppText';
import { colors, radii } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

type Props = TextInputProps & { label: string; hint?: string; error?: string; password?: boolean };
export function Field({ label, hint, error, password, style, ...input }: Props) {
  const { t } = useUiLanguage();
  const [revealed, setRevealed] = useState(false);
  return <View style={styles.field}>
    <AppText accessible={false} importantForAccessibility="no" style={styles.label}>{label}</AppText>
    <View style={[styles.row, error && styles.invalid]}>
      <TextInput {...input} accessibilityLabel={input.accessibilityLabel ?? label} placeholderTextColor={colors.muted} secureTextEntry={password ? !revealed : input.secureTextEntry} style={[styles.input, style]} />
      {password ? <Pressable accessibilityRole="button" accessibilityLabel={t(revealed ? 'auth.hidePasswordLabel' : 'auth.showPasswordLabel')} accessibilityState={{ selected: revealed }} onPress={() => setRevealed((value) => !value)} style={styles.toggle}><AppText style={styles.toggleText}>{t(revealed ? 'auth.hidePassword' : 'auth.showPassword')}</AppText></Pressable> : null}
    </View>
    {error || hint ? <AppText accessibilityLiveRegion={error ? 'polite' : undefined} style={[styles.hint, error && styles.error]}>{error ?? hint}</AppText> : null}
  </View>;
}
const styles = StyleSheet.create({ field: { gap: 7, alignSelf: 'stretch' }, label: { color: colors.text, fontSize: 14, fontWeight: '600' }, row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.lineDeep, borderRadius: radii.medium, backgroundColor: colors.surface }, invalid: { borderColor: colors.danger }, input: { minWidth: 0, flex: 1, minHeight: 52, padding: 14, color: colors.text, fontFamily: fontFamilies.medium, fontSize: 16 }, toggle: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 }, toggleText: { fontSize: 12, color: colors.brandText, fontWeight: '600' }, hint: { color: colors.muted, fontSize: 12, lineHeight: 18 }, error: { color: colors.dangerText } });
