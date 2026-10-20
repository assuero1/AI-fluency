import type { TextStyle } from 'react-native';

export const fontFamilies = {
  regular: 'Nunito_400Regular',
  medium: 'Nunito_500Medium',
  semibold: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  extrabold: 'Nunito_800ExtraBold',
  black: 'Nunito_900Black',
  celebration: 'Fredoka_500Medium',
} as const;

export const talkitoFontAssets = {
  [fontFamilies.celebration]: require('../../assets/fonts/Fredoka-Medium.ttf'),
  [fontFamilies.regular]: require('../../assets/fonts/Nunito-Regular.ttf'),
  [fontFamilies.medium]: require('../../assets/fonts/Nunito-Medium.ttf'),
  [fontFamilies.semibold]: require('../../assets/fonts/Nunito-SemiBold.ttf'),
  [fontFamilies.bold]: require('../../assets/fonts/Nunito-Bold.ttf'),
  [fontFamilies.extrabold]: require('../../assets/fonts/Nunito-ExtraBold.ttf'),
  [fontFamilies.black]: require('../../assets/fonts/Nunito-Black.ttf'),
} as const;

export type TalkitoFontWeight = keyof typeof fontFamilies;

export function font(weight: TalkitoFontWeight): Pick<TextStyle, 'fontFamily' | 'fontWeight'> {
  // Each static face already carries its weight. Omitting fontWeight avoids
  // synthetic Android weight substitution while keeping one portable helper.
  return { fontFamily: fontFamilies[weight] };
}
