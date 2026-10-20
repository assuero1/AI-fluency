import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import Svg, { Polyline } from 'react-native-svg';
import { chartPoints } from '@talkito/contracts';

import { colors, radii } from '@/theme/tokens';

type MiniChartProps = {
  values: number[];
  labels?: string[];
  accessibilityLabel: string;
  tone?: 'primary' | 'info';
};

const WIDTH = 280;
const HEIGHT = 72;

export function MiniChart({ values, labels, accessibilityLabel, tone = 'primary' }: MiniChartProps) {
  const caption = labels?.length ? `${labels[0]} → ${labels[labels.length - 1]}` : null;
  return (
    <View accessible accessibilityLabel={accessibilityLabel} accessibilityRole="image" style={styles.root}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.canvas}>
        <Svg height="84" preserveAspectRatio="none" viewBox={`0 0 ${WIDTH} ${HEIGHT + 12}`} width="100%">
          <Polyline
            fill="none"
            points={chartPoints(values, WIDTH, HEIGHT)}
            stroke={tone === 'info' ? colors.info : colors.brandText}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={3}
            transform="translate(0 6)"
          />
        </Svg>
      </View>
      {caption ? <Text style={styles.caption}>{caption}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  canvas: { height: 84, overflow: 'hidden', borderRadius: radii.medium, backgroundColor: colors.surface },
  caption: { color: colors.muted, fontSize: 12 },
});
