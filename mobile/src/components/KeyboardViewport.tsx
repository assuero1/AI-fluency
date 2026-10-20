import { useRef, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, View, type KeyboardAvoidingViewProps } from 'react-native';

/** Fixed composers need their actual screen origin, including safe areas and sheets. */
export function KeyboardViewport(props: KeyboardAvoidingViewProps) {
  const origin = useRef<View>(null);
  const [top, setTop] = useState(0);
  return <View collapsable={false} ref={origin} style={styles.fill} onLayout={() => {
    origin.current?.measureInWindow((_x, y) => setTop(y));
  }}><KeyboardAvoidingView {...props} keyboardVerticalOffset={top} /></View>;
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
