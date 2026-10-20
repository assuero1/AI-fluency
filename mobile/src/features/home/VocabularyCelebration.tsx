import { useUiLanguage } from '@/i18n/LanguageProvider';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

type Props = { count: number; weeklyNew: number; isVocabularyCount: boolean; onPress: () => void };

export function VocabularyCelebration({ count, weeklyNew, isVocabularyCount, onPress }: Props) {
  const { t, locale } = useUiLanguage();
  const hasWords = count > 0;
  return (
    <View style={styles.card}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{hasWords ? t('home.vocabularyGrows') : t('home.vocabularyStarts')}</Text>
        <TalkitoIcon name="book-open" size={30} />
      </View>
      <View style={styles.summary}>
        <View style={styles.numberRow}>
          {hasWords ? <TalkitoIcon name="party-popper" size={30} /> : null}
          <Text adjustsFontSizeToFit minimumFontScale={0.6} numberOfLines={1} style={styles.number}>{count.toLocaleString(locale)}</Text>
          {hasWords ? <TalkitoIcon name="sparkles" size={30} /> : null}
        </View>
        <Text style={styles.caption}>{isVocabularyCount ? t('home.vocabularyCount', { count }) : t('home.wordUses')}</Text>
        {weeklyNew > 0 ? <View style={styles.growth}><Text style={styles.growthText}>{t('home.weekGrowth', { count: weeklyNew })}</Text></View> : <Text style={styles.emptyHint}>{hasWords ? t('home.eachWordJourney') : t('home.learnFirstWords')}</Text>}
      </View>
      <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
        <Text style={styles.actionText}>{t('home.viewMyWords')}</Text>
        <TalkitoIcon name="chevron-right" size={24} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large, paddingHorizontal: 18, paddingTop: 18 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '800' },
  summary: { alignItems: 'center', gap: 8, paddingVertical: 18 },
  numberRow: { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12 },
  number: { flexShrink: 1, fontFamily: fontFamilies.celebration, fontSize: 64, color: colors.brandText, textAlign: 'center', fontVariant: ['tabular-nums'] },
  caption: { color: colors.muted, fontSize: 14, textAlign: 'center' },
  growth: { marginTop: 4, paddingHorizontal: 14, paddingVertical: 7, borderRadius: radii.pill, backgroundColor: colors.brandSoft },
  growthText: { color: colors.brandText, fontSize: 13, fontWeight: '800' },
  emptyHint: { color: colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  action: { minHeight: 52, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: colors.line },
  actionText: { flex: 1, color: colors.brandText, fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.65 },
});
