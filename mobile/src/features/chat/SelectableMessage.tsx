import { type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type TextStyle } from 'react-native';
import { AppText as Text } from '@/components/AppText';

export type SelectableGestureTarget = (props: {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<TextStyle>;
}) => ReactNode;

type Props = {
  text: string;
  children?: ReactNode;
  renderTools?: () => ReactNode;
  renderContent?: (renderGestureTarget: SelectableGestureTarget) => ReactNode;
  textStyle?: TextStyle;
  onWordPress?: () => void;
};

export function SelectableMessage({ children, renderTools, renderContent, textStyle, onWordPress }: Props) {
  return <>
    {renderContent ? (
      <View accessible={false} importantForAccessibility="no">
        {renderContent((target) => (
          <Text
            accessibilityHint={target.accessibilityHint}
            accessibilityLabel={target.accessibilityLabel}
            accessibilityRole={target.onPress ? 'button' : 'text'}
            accessible
            onPress={target.onPress}
            style={target.style}>
            {target.children}
          </Text>
        ))}
      </View>
    ) : (
      <Pressable onPress={onWordPress}>
        <Text selectable style={textStyle}>{children}</Text>
      </Pressable>
    )}
    {renderTools?.()}
  </>;
}
