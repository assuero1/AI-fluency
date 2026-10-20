import type { WordsListItem, WordStrengthLevel } from '@talkito/contracts';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { translateUi, type InterfaceLocale } from '@talkito/contracts';

type WordRowProps = { word: WordsListItem; isSpeaking: boolean; onOpen: (wordId: string) => void; onPronounce: (word: WordsListItem) => void };

export const WordRow = memo(function WordRow({ word, isSpeaking, onOpen, onPronounce }: WordRowProps) {
  const { t, locale } = useUiLanguage();
  const formatNumber = new Intl.NumberFormat(locale).format;
  const strengthLabels: Record<WordStrengthLevel, string> = { new: t('ml.words.strengthNew'), learning: t('ml.words.strengthLearning'), consolidating: t('ml.words.strengthConsolidating'), strong: t('ml.words.strengthStrong') };
  return (
    <View style={styles.row}>
      <View style={[styles.bookBubble, word.needsReview && styles.warningBubble]}><TalkitoIcon name="book-open" size={42} /></View>
      <Pressable accessibilityRole="button" onPress={() => onOpen(word.id)} style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{word.displayText}</Text>
          <Text style={styles.useCount}>+{formatNumber(word.totalUses)}</Text>
          <Text style={[styles.strength, strengthStyle(word.strengthLevel)]}>{strengthLabels[word.strengthLevel]}</Text>
        </View>
        <Text style={styles.translation}>{word.translation}</Text>
        <Text style={styles.foot}>{word.needsReview ? t('ml.words.reviewNow') : formatLastUsed(word.lastUsedAt, locale)}{word.correctionCount > 0 ? ` · ${t('ml.words.corrections', { count: word.correctionCount })}` : ''}</Text>
      </Pressable>
      <Pressable accessibilityLabel={t('ml.words.listenWord', { word: word.displayText })} accessibilityRole="button" accessibilityState={{ busy: isSpeaking, disabled: isSpeaking }} disabled={isSpeaking} onPress={() => onPronounce(word)} style={({ pressed }) => [styles.voice, pressed && styles.pressed]}>
        {isSpeaking ? <TalkitoIcon name="loader" size={22} /> : <TalkitoIcon name="volume" size={26} />}
      </Pressable>
    </View>
  );
}, areWordRowsEqual);

function areWordRowsEqual(previous: WordRowProps, next: WordRowProps) {
  const left = previous.word;
  const right = next.word;
  return previous.isSpeaking === next.isSpeaking && previous.onOpen === next.onOpen && previous.onPronounce === next.onPronounce
    && left.id === right.id && left.displayText === right.displayText && left.translation === right.translation
    && left.totalUses === right.totalUses && left.lastUsedAt === right.lastUsedAt && left.correctionCount === right.correctionCount
    && left.needsReview === right.needsReview && left.strengthLevel === right.strengthLevel;
}

function strengthStyle(level: WordStrengthLevel) {
  if (level === 'learning') return styles.learning;
  if (level === 'consolidating') return styles.consolidating;
  if (level === 'strong') return styles.strong;
  return styles.new;
}

function formatLastUsed(value: string, locale: InterfaceLocale) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return translateUi(locale, 'ml.words.recentUse');
  const days = Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
  if (days === 0) return translateUi(locale, 'ml.words.usedToday');
  if (days === 1) return translateUi(locale, 'ml.words.usedYesterday');
  return translateUi(locale, 'ml.words.usedDays', { count: days });
}

const styles = StyleSheet.create({
  row: { minHeight: 94, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 13, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface },
  bookBubble: { width: 58, height: 58, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  warningBubble: { backgroundColor: colors.warningSoft },
  copy: { minWidth: 0, flex: 1, gap: 3 },
  titleRow: { minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[1] },
  title: { color: colors.text, fontFamily: fontFamilies.bold, fontSize: 18, lineHeight: 23 },
  useCount: { overflow: 'hidden', paddingHorizontal: spacing[2], paddingVertical: 3, borderRadius: radii.pill, backgroundColor: colors.brandSoft, color: colors.brandText, fontFamily: fontFamilies.extrabold, fontSize: 12 },
  strength: { overflow: 'hidden', paddingHorizontal: spacing[2], paddingVertical: 3, borderRadius: radii.pill, fontFamily: fontFamilies.bold, fontSize: 11 },
  new: { backgroundColor: colors.surface2, color: colors.muted }, learning: { backgroundColor: colors.warningSoft, color: colors.warning }, consolidating: { backgroundColor: colors.infoSoft, color: colors.info }, strong: { backgroundColor: colors.brandSoft, color: colors.brandText },
  translation: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 14, lineHeight: 19 },
  foot: { marginTop: spacing[1], color: colors.subtle, fontFamily: fontFamilies.semibold, fontSize: 12, lineHeight: 17 },
  voice: { width: 48, height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: colors.wordsSoft }, pressed: { opacity: 0.6 },
});
