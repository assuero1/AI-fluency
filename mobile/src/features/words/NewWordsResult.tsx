import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { ActionButton } from '@/components/ActionButton';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { SessionCelebration } from '@/components/SessionCelebration';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import type { AchievementUnlock } from '@/features/gamification/AchievementToast';
import { classifyNewWordRarity, newWordsResultTargetCounts } from './contract';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export type NewWordsResultData = {
  score: number;
  wordCount: number;
  sentenceCount: number;
  correctSentences: number;
  newSensesAdded: number;
  words: { kind?: 'new_word' | 'new_sense'; wordId: string; senseId: string; lemma: string; translation: string; partOfSpeech: string }[];
  achievementsUnlocked?: AchievementUnlock[];
};

type Props = {
  result: NewWordsResultData;
  celebrationKey: string;
  scopeKey: string;
  busy: boolean;
  onLearnMore: () => void;
  onReviewCards: () => void;
  onUseInConversation: () => void;
  onBackToWords: () => void;
};

export function NewWordsResult({ result, celebrationKey, scopeKey, busy, onLearnMore, onReviewCards, onUseInConversation, onBackToWords }: Props) {
  const { t } = useUiLanguage();
  const counts = newWordsResultTargetCounts(result.words);
  return (
    <View style={styles.card}>
      <SessionCelebration eyebrow={t('ml.new.practiceFinished')} eventKey={celebrationKey} scopeKey={scopeKey} score={result.score} />
      <Text style={styles.subtitle}>{t('ml.new.correctSentences', { correct: String(result.correctSentences), total: String(result.sentenceCount) })}</Text>
      <View style={styles.metrics}>
        {counts.newWords > 0 ? <Metric label={t('ml.new.newWordsMetric', { count: counts.newWords })} value={String(counts.newWords)} /> : null}
        {counts.newSenses > 0 ? <Metric label={t('ml.new.practicedMeanings', { count: counts.newSenses })} value={String(counts.newSenses)} /> : null}
        {counts.unspecified > 0 ? <Metric label={t('ml.new.practicedItems', { count: counts.unspecified })} value={String(counts.unspecified)} /> : null}
        {result.newSensesAdded > 0 ? <Metric label={t('ml.new.newMeaningsMetric')} value={String(result.newSensesAdded)} /> : null}
      </View>
      <View accessibilityLabel={t('ml.new.practicedContent')} style={styles.words}>
        <Text accessibilityRole="header" style={styles.wordsTitle}>{t('ml.new.practicedContent')}</Text>
        {result.words.map((word) => {
          const rarity = classifyNewWordRarity(word);
          return (
            <View key={`${word.wordId}:${word.senseId}`} style={styles.word}>
              <View style={styles.wordCopy}>
                <Text style={styles.lemma}>{word.lemma}</Text>
                <Text style={styles.translation}>{word.translation}</Text>
                <View style={styles.badge}>
                  <TalkitoIcon name={rarity.icon} size={16} />
                  <Text style={styles.badgeText}>{rarity.rarity === 'essential' ? t('ml.new.rarityEssential') : rarity.rarity === 'native_expression' ? t('ml.new.rarityNative') : t('ml.new.rarityPower')}</Text>
                </View>
              </View>
              <View style={styles.completion}>
                <TalkitoIcon name="check" size={20} />
                <Text style={styles.completionText}>{t('ml.new.wordPracticeCompleted')}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <ActionButton busy={busy} disabled={!result.words.length} fullWidth icon={<TalkitoIcon name="listening-bubble" size={28} />} label={t('ml.new.testConversation', { count: result.wordCount })} onPress={onUseInConversation} section="words" />
      <View style={{ alignSelf: 'stretch' }}><CollapsibleSection title={t('ml.new.otherWays')}>
        <ActionButton disabled={busy} fullWidth label={t('ml.new.learnMore')} onPress={onLearnMore} section="words" variant="outline" />
        <ActionButton disabled={busy || !result.words.length} fullWidth label={t('ml.new.reviewCards')} onPress={onReviewCards} section="words" variant="outline" />
      </CollapsibleSection></View>
      <ActionButton disabled={busy} fullWidth label={t('review.backWords')} onPress={onBackToWords} section="words" variant="outline" />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  card: { gap: 16, padding: 20, alignItems: 'center', borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  subtitle: { color: colors.muted, textAlign: 'center', lineHeight: 20 },
  metrics: { alignSelf: 'stretch', flexDirection: 'row', gap: 8 },
  metric: { flex: 1, minHeight: 56, padding: 8, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, backgroundColor: colors.brandSoft },
  metricValue: { color: colors.text, fontSize: 18, fontWeight: '900' },
  metricLabel: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  words: { alignSelf: 'stretch' },
  wordsTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  word: { minHeight: 80, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  wordCopy: { flex: 1, minWidth: 0 },
  badge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 2, marginTop: 5, borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  badgeText: { color: colors.wordsText, fontSize: 11, fontWeight: '800', flexShrink: 1 },
  lemma: { color: colors.text, fontSize: 17, fontWeight: '900' },
  translation: { color: colors.muted, fontSize: 14, marginTop: 2 },
  completion: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1, maxWidth: '45%' },
  completionText: { color: colors.brandText, fontSize: 13, fontWeight: '700', flexShrink: 1 },
});
