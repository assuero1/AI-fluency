import { forwardRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import type { SectionTone } from '@talkito/contracts';
import { borders, colors, layout, onSolid, radii, sections, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

export type ActionButtonVariant = 'primary' | 'dark' | 'outline' | 'danger';

export type ActionButtonProps = Omit<PressableProps, 'children' | 'disabled' | 'style'> & {
  label: string;
  variant?: ActionButtonVariant;
  section?: SectionTone;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  errorMessage?: string;
  icon?: ReactNode;
  fullWidth?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const ActionButton = forwardRef<React.ElementRef<typeof Pressable>, ActionButtonProps>(function ActionButton(
  {
    label,
    variant = 'primary',
    section = 'brand',
    disabled = false,
    busy = false,
    busyLabel,
    errorMessage,
    icon,
    fullWidth = false,
    compact = false,
    accessibilityLabel,
    onFocus,
    onBlur,
    style,
    ...pressableProps
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || busy;
  const palette = sections[section];
  const foreground = variant === 'outline'
    ? palette.text
    : variant === 'primary' ? onSolid[section] : colors.white;
  const background = variant === 'primary'
    ? palette.solid
    : variant === 'outline'
      ? palette.soft
      : variant === 'danger'
        ? colors.danger
        : colors.darkCta;
  const depth = variant === 'primary'
    ? palette.deep
    : variant === 'danger'
      ? colors.dangerDeep
      : variant === 'dark'
        ? colors.neutralDeep
        : 'transparent';

  return (
    <View style={[fullWidth && styles.fullWidth, style]}>
      <Pressable
        {...pressableProps}
        accessibilityLabel={accessibilityLabel ?? (busy ? busyLabel ?? label : label)}
        accessibilityRole="button"
        accessibilityState={{ disabled: isDisabled, busy }}
        accessibilityHint={errorMessage || pressableProps.accessibilityHint}
        disabled={isDisabled}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        ref={ref}
        style={({ pressed }) => [
          styles.button,
          compact && styles.compact,
          fullWidth && styles.fullWidth,
          { backgroundColor: background, borderBottomColor: depth },
          variant === 'outline' && styles.outline,
          focused && { outlineColor: palette.solid, outlineWidth: borders.focusWidth },
          isDisabled && styles.disabled,
          pressed && !isDisabled && (variant === 'outline' ? styles.outlinePressed : styles.solidPressed),
        ]}>
        {busy ? <ActivityIndicator color={isDisabled ? colors.subtle : foreground} size="small" /> : icon}
        <Text
          accessibilityElementsHidden
          allowFontScaling
          style={[
            styles.label,
            variant === 'outline' && styles.outlineLabel,
            compact && styles.compactLabel,
            { color: foreground },
            isDisabled && styles.disabledLabel,
          ]}>
          {busy ? busyLabel ?? label : label}
        </Text>
      </Pressable>
      {errorMessage ? (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" allowFontScaling style={styles.error}>
          {errorMessage}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  button: {
    minHeight: layout.minimumActionHeight,
    paddingHorizontal: 22,
    paddingVertical: spacing[2],
    borderRadius: radii.pill,
    borderWidth: 0,
    // Profundidade "chunky": a sombra dura do botão é a própria borda inferior.
    borderBottomWidth: 3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    outlineWidth: 0,
    outlineOffset: borders.focusOffset,
    outlineStyle: 'solid',
  },
  compact: { minHeight: layout.minimumDialogActionHeight, paddingHorizontal: spacing[3] },
  fullWidth: { width: '100%' },
  outline: { borderBottomWidth: 0 },
  solidPressed: { transform: [{ translateY: 3 }], borderBottomWidth: 0 },
  outlinePressed: { transform: [{ scale: 0.98 }], opacity: 0.9 },
  disabled: { backgroundColor: colors.neutralSoft, borderBottomColor: 'transparent', opacity: 1 },
  label: { flexShrink: 1, textAlign: 'center', fontFamily: fontFamilies.bold, fontSize: typeScale.rowTitle, lineHeight: 22 },
  outlineLabel: { fontFamily: fontFamilies.bold },
  compactLabel: { fontSize: typeScale.meta, lineHeight: 19 },
  disabledLabel: { color: colors.subtle },
  error: { marginTop: spacing[2], color: colors.dangerText, fontFamily: fontFamilies.bold, fontSize: typeScale.meta, lineHeight: 19 },
});
