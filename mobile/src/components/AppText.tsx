import { createContext, forwardRef, useContext } from 'react';
import { Text as NativeText, StyleSheet, type TextProps } from 'react-native';
import { fontFamilies } from '@/theme/typography';

const TextFaceContext = createContext<string>(fontFamilies.medium);

/** Use the bundled static face instead of Android's synthetic font weight. */
export const AppText = forwardRef<NativeText, TextProps>(function AppText({ style, ...props }, ref) {
  const inheritedFace = useContext(TextFaceContext);
  const resolved = StyleSheet.flatten(style);
  const weight = resolved?.fontWeight;
  const face = weight === '900' ? fontFamilies.extrabold
    : weight === '800' || weight === '700' || weight === 'bold' ? fontFamilies.bold
      : weight === '600' ? fontFamilies.semibold
        : weight === '400' || weight === 'normal' ? fontFamilies.regular : inheritedFace;
  const family = resolved?.fontFamily ?? face;
  return <TextFaceContext.Provider value={family}><NativeText {...props} ref={ref} style={[style, { fontFamily: family, fontWeight: 'normal' }]} /></TextFaceContext.Provider>;
});
