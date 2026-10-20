import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

import { buildNewSensePreview, classifyNewWordRarity, type NewWordPreview } from './contract';
import { NewWordsSpeechPlayer } from './NewWordsPractice';

type Props = {
  word: NewWordPreview;
  index: number;
  flipped: boolean;
  languageCode: string;
  onFlip: () => void;
};

export function NativeUnboxingCard({ word, index, flipped, languageCode, onFlip }: Props) {
  const { t } = useUiLanguage();
  const rarity = classifyNewWordRarity(word);
  const sensePreview = buildNewSensePreview(word);
  const rarityLabel = rarity.rarity === 'essential' ? t('ml.new.rarityEssential') : rarity.rarity === 'native_expression' ? t('ml.new.rarityNative') : t('ml.new.rarityPower');
  if (!flipped) return (
    <Pressable
      accessibilityHint={t('ml.new.unboxingHint')}
      accessibilityLabel={t('ml.new.unboxingLabel', { index: String(index + 1) })}
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      onPress={onFlip}
      style={({ pressed }) => [styles.card, styles.front, pressed && styles.pressed]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.face}>
        <TalkitoIcon name="sparkles" size={34} />
        <Text style={styles.number}>#{index + 1}</Text>
        <Text style={styles.meta}>{word.kind === 'new_sense' ? t('ml.new.newSenseForYou') : t('ml.new.newWordForYou')}</Text>
        <Text style={styles.tap}>{t('ml.new.tapReveal')}</Text>
      </View>
    </Pressable>
  );
  return (
    <View style={[styles.card, styles.back]}>
      <View style={styles.face}>
        <View style={styles.badge}><TalkitoIcon name={rarity.icon} size={16} /><Text style={styles.badgeText}>{rarityLabel}</Text></View>
        <Text style={styles.lemma}>{word.lemma}</Text>
        <Text style={styles.translation}>{word.translation}</Text>
        {sensePreview ? <View style={styles.sensePreview}>
          <Text style={styles.senseTitle}>{t('ml.new.newSenseForYou')}</Text>
          {sensePreview.explanation ? <Text style={styles.senseText}>{sensePreview.explanation}</Text> : null}
          {sensePreview.knownMeaning ? <Text style={styles.senseText}>{t('ml.new.familiarMeaning', { meaning: sensePreview.knownMeaning })}</Text> : null}
        </View> : null}
        <NewWordsSpeechPlayer compact iconOnly id={`reveal:${word.wordId}:${word.senseId}`} label={t('ml.words.listenWord', { word: word.lemma })} languageCode={languageCode} text={word.lemma} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', minHeight: 116, overflow: 'hidden', borderWidth: 2, borderRadius: radii.large },
  front: { borderColor: colors.words, backgroundColor: colors.wordsSoft },
  back: { borderColor: colors.line, backgroundColor: colors.surface },
  pressed: { transform: [{ scale: 0.98 }] },
  face: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[1], padding: spacing[1] },
  number: { color: colors.wordsText, fontFamily: fontFamilies.black, fontSize: 15 },
  meta: { color: colors.text, fontFamily: fontFamilies.bold, fontSize: 12, textAlign: 'center' },
  tap: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 10 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[2], borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  badgeText: { color: colors.wordsText, fontFamily: fontFamilies.extrabold, fontSize: 10 },
  lemma: { color: colors.text, fontFamily: fontFamilies.black, fontSize: 20, lineHeight: 24, textAlign: 'center' },
  sensePreview: { gap: spacing[1], padding: spacing[2], alignSelf: 'stretch' },
  senseTitle: { color: colors.wordsText, fontFamily: fontFamilies.bold, fontSize: 13, textAlign: 'center' },
  senseText: { color: colors.text, fontFamily: fontFamilies.medium, fontSize: 13, textAlign: 'center' },
  translation: { color: colors.muted, fontFamily: fontFamilies.bold, fontSize: 13, textAlign: 'center' },
});
