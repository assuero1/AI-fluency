import { StyleSheet, View } from 'react-native';
import { AppText } from '@/components/AppText';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';

export type SavedVocabularyRow = { id: string; displayText: string; translation: string };

export function SavedVocabularyCard({ title, notice, words, hideTranslations = false }: { title: string; notice: string | null; words: SavedVocabularyRow[]; hideTranslations?: boolean }) {
  return <View style={styles.card}>
    <View style={styles.header}>
      <View style={styles.badge}><TalkitoIcon name="check-stamp" size={36} /></View>
      <View style={styles.flex}>
        <AppText accessibilityRole="header" style={styles.title}>{title}</AppText>
        {notice ? <AppText accessibilityLiveRegion="polite" style={styles.notice}>{notice}</AppText> : null}
      </View>
    </View>
    <View style={styles.list}>
      {words.map((word, index) => <View key={word.id} style={[styles.row, index > 0 && styles.divider]}>
        <View style={styles.wordIcon}><TalkitoIcon name="book-open" size={28} /></View>
        <View style={styles.flex}>
          <AppText style={styles.word}>{word.displayText}</AppText>
          {!hideTranslations && word.translation ? <AppText style={styles.translation}>{word.translation}</AppText> : null}
        </View>
      </View>)}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.large, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, backgroundColor: colors.brandSoft },
  badge: { width: 48, height: 48, borderRadius: radii.medium, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  title: { color: colors.brandText, fontSize: 17, lineHeight: 23, fontWeight: '800' },
  notice: { marginTop: 4, color: colors.brandText, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  list: { paddingHorizontal: 16 },
  row: { minHeight: 76, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  wordIcon: { width: 40, height: 40, borderRadius: radii.small, backgroundColor: colors.wordsSoft, alignItems: 'center', justifyContent: 'center' },
  word: { color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '800' },
  translation: { color: colors.wordsText, marginTop: 2, fontSize: 15, lineHeight: 21, fontWeight: '700' },
});
