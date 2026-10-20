import type { WordsSummaryData } from '@talkito/contracts';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export function WordsSummary({ summary }: { summary: WordsSummaryData }) {
  const { t, locale } = useUiLanguage();
  const formatNumber = new Intl.NumberFormat(locale).format;
  const progress = Math.max(0, Math.min(100, (summary.weeklyNew / Math.max(1, summary.weeklyGoal)) * 100));
  const distributionParams = { strong: formatNumber(summary.strongWords), learning: formatNumber(summary.learningWords), review: formatNumber(summary.reviewWords), unused: formatNumber(summary.unusedWords) };
  const distributionLabel = t('ml.words.distribution', distributionParams);

  return (
    <View style={styles.card}>
      <View style={styles.summaryRow}>
        <View style={styles.usesColumn}>
          <Text style={styles.big}>{formatNumber(summary.totalWords)}</Text>
          <Text style={styles.meta}>{t('ml.words.savedLabel', { count: summary.totalWords })}</Text>
          <Text style={styles.meta}>{formatNumber(summary.totalUses)} {t('ml.words.usesInConversations')}</Text>
        </View>
        <View style={styles.weekColumn}>
          <Text style={styles.accent}>+{formatNumber(summary.weeklyNew)}</Text>
          <Text style={styles.meta}>{t('ml.words.newThisWeek')}</Text>
          <Text style={styles.review}>{formatNumber(summary.toReview)}</Text>
          <Text style={styles.meta}>{t('ml.words.toReview')}</Text>
        </View>
      </View>
      <View accessibilityLabel={t('ml.words.weeklyGoal', { done: formatNumber(summary.weeklyNew), goal: formatNumber(summary.weeklyGoal) })} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: summary.weeklyGoal, now: Math.min(summary.weeklyNew, summary.weeklyGoal) }} style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${progress}%` }]} />
      </View>
      <Text style={styles.meta}>{t('ml.words.weeklyGoalShort', { done: formatNumber(summary.weeklyNew), goal: formatNumber(summary.weeklyGoal) })}</Text>
      {summary.totalWords > 0 ? (
        <View style={styles.distributionWrap}>
          <View accessibilityLabel={distributionLabel} accessibilityRole="image" style={styles.distribution}>
            <DistributionPart color={colors.calendar} value={summary.learningWords} />
            <DistributionPart color={colors.chat} value={summary.reviewWords} />
            <DistributionPart color={colors.brand} value={summary.strongWords} />
            <DistributionPart color={colors.lineDeep} value={summary.unusedWords} />
          </View>
          <Text style={styles.distributionCaption}>{t('ml.words.distributionShort', distributionParams)}</Text>
        </View>
      ) : null}
    </View>
  );
}

function DistributionPart({ color, value }: { color: string; value: number }) {
  if (value <= 0) return null;
  return <View style={[styles.distributionPart, { backgroundColor: color, flexGrow: value }]} />;
}

const styles = StyleSheet.create({
  card: { gap: 14, padding: 24, borderRadius: radii.large, backgroundColor: colors.surface },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[6] },
  usesColumn: { flex: 1 },
  weekColumn: { flex: 1.35 },
  big: { color: colors.text, fontFamily: fontFamilies.black, fontSize: 38, lineHeight: 43 },
  accent: { color: colors.wordsText, fontFamily: fontFamilies.bold, fontSize: 17, lineHeight: 22 },
  review: { marginTop: spacing[3], color: colors.text, fontFamily: fontFamilies.bold, fontSize: 17, lineHeight: 22 },
  meta: { color: colors.muted, fontFamily: fontFamilies.semibold, fontSize: 14, lineHeight: 20 },
  progressTrack: { height: 10, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  progressFill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.words },
  distributionWrap: { gap: spacing[2], paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  distribution: { height: 12, flexDirection: 'row', gap: 2 },
  distributionPart: { minWidth: 4, flexBasis: 0, borderRadius: radii.xs },
  distributionCaption: { color: colors.muted, fontFamily: fontFamilies.semibold, fontSize: 12, lineHeight: 17 },
});
