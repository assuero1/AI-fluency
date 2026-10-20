import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { ScreenHeader } from '@/components/ScreenHeader';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import type { NativeLanguageCode } from '@talkito/contracts';

import { revealProgress, type NewWordPreview } from './contract';
import { NativeUnboxingCard } from './NativeUnboxingCard';

type Props = {
  words: NewWordPreview[];
  languageCode: string;
  sessionNativeLanguageCode: NativeLanguageCode;
  onStartPractice: () => void;
  onExit: () => void;
};

export function NewWordsReveal({ words, languageCode, sessionNativeLanguageCode, onStartPractice, onExit }: Props) {
  const { t, nativeLanguageCode: accountNativeLanguage } = useUiLanguage();
  const insets = useSafeAreaInsets();
  const [revealedWordIds, setRevealedWordIds] = useState<Set<string>>(() => new Set());
  const progress = useMemo(() => revealProgress(words, revealedWordIds), [revealedWordIds, words]);
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.topRow}>
          <ActionButton compact label={t('review.exit')} onPress={onExit} section="words" variant="outline" />
          <Text accessibilityLiveRegion="polite" style={styles.pill}>{t('ml.new.cardsRevealed', { revealed: String(progress.revealed), total: String(progress.total) })}</Text>
        </View>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: progress.total, now: progress.revealed }} style={styles.track}>
          <View style={[styles.fill, { width: `${Math.round((progress.revealed / Math.max(1, progress.total)) * 100)}%` }]} />
        </View>
        <ScreenHeader centered subtitle={t('ml.new.wordsDiscover', { count: progress.total })} title={t('ml.new.newWords')} />
        {accountNativeLanguage !== sessionNativeLanguageCode ? <Text style={styles.help}>{t('practice.originalLanguage', { language: t(`language.${sessionNativeLanguageCode}`) })}</Text> : null}
        <View style={styles.cards}>
          {words.map((word, index) => (
            <NativeUnboxingCard
              flipped={revealedWordIds.has(word.wordId)}
              index={index}
              key={`${word.wordId}:${word.senseId}`}
              languageCode={languageCode}
              onFlip={() => setRevealedWordIds((previous) => new Set(previous).add(word.wordId))}
              word={word}
            />
          ))}
        </View>
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: Math.max(spacing[3], insets.bottom) }]}>
        {progress.allRevealed
          ? <ActionButton fullWidth label={t('ml.new.startPracticing')} onPress={onStartPractice} section="words" />
          : <><Text style={styles.help}>{t('ml.new.tapCards')}</Text><ActionButton fullWidth label={t('ml.new.revealAll')} onPress={() => setRevealedWordIds(new Set(words.map((word) => word.wordId)))} section="words" variant="outline" /></>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: spacing[3], gap: spacing[3] },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  pill: { overflow: 'hidden', paddingHorizontal: spacing[3], paddingVertical: spacing[2], color: colors.wordsText, fontFamily: fontFamilies.extrabold, fontSize: 12, borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  track: { height: 9, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  fill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.words },
  cards: { gap: spacing[2] },
  footer: { gap: spacing[2], paddingHorizontal: spacing[3], paddingTop: spacing[2], borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.background },
  help: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 13, textAlign: 'center' },
});
