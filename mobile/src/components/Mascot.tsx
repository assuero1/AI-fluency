import { Image, StyleSheet, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme/tokens';

export const mascotArtwork: ImageSourcePropType = require('../../assets/images/mascot-illustrated-v4.png');
const professorArtwork: ImageSourcePropType = require('../../assets/images/mascot-teacher.png');
export const conversadorArtwork: ImageSourcePropType = require('../../assets/images/mascot-chat.png');
const professorFaceArtwork: ImageSourcePropType = require('../../assets/images/mascot-professor-face.png');
const conversadorFaceArtwork: ImageSourcePropType = require('../../assets/images/mascot-conversador-face.png');

type Props = { size?: number; variant?: 'portrait' | 'full'; role?: 'conversador' | 'professor'; style?: StyleProp<ViewStyle> };
export function Mascot({ size = 48, variant = 'portrait', role, style }: Props) {
  const artwork = role === 'professor'
    ? variant === 'full' ? professorArtwork : professorFaceArtwork
    : role === 'conversador'
      ? variant === 'full' ? conversadorArtwork : conversadorFaceArtwork
      : mascotArtwork;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width: size, height: variant === 'portrait' ? size : size * 1.3 }, variant === 'portrait' && styles.portrait, style]}>
    <Image accessible={false} source={artwork} resizeMode="contain" style={role && variant === 'portrait'
      ? { width: size, height: size }
      : { width: size * 1.3, height: size * 1.3, marginLeft: -size * .15, marginTop: variant === 'portrait' ? size * .07 : 0 }} />
  </View>;
}
const styles = StyleSheet.create({ portrait: { alignItems: 'center', overflow: 'hidden', borderRadius: 100, backgroundColor: colors.brandSoft } });
