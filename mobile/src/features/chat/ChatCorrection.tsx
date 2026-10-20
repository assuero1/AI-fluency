import { useUiLanguage } from '@/i18n/LanguageProvider';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { MessageActions } from './MessageActions';
import { correctionOriginalSegments } from './correction-diff';

type Props = { original: string; corrected: string; explanation: string };

export function ChatCorrection({ original, corrected, explanation }: Props) {
  const { t } = useUiLanguage();
  return (
    <View style={styles.wrap}>
      <CollapsibleSection title={t('chat.correctionTitle')}>
        <View style={styles.content}>
          <View style={styles.group}>
            <Text style={styles.label}>{t('chat.youWrote')}</Text>
            <Text style={styles.original}>
              {correctionOriginalSegments(original, corrected).map((segment, index) => (
                <Text key={index} style={segment.changed ? styles.changed : undefined}>{segment.text}</Text>
              ))}
            </Text>
          </View>
          <View style={styles.group}>
            <Text style={styles.label}>{t('chat.tryInstead')}</Text>
            <View style={styles.suggestion}><Text selectable style={styles.corrected}>{corrected}</Text></View>
          </View>
          <View style={styles.group}>
            <View style={styles.reasonHeading}><TalkitoIcon name="lightbulb" size={24} /><Text accessibilityRole="header" style={styles.reasonTitle}>{t('chat.why')}</Text></View>
            <Text selectable style={styles.explanation}>{explanation}</Text>
          </View>
          <View style={styles.actions}>
            <MessageActions label={t('chat.copyCorrection')} text={corrected} translate={false} />
          </View>
        </View>
      </CollapsibleSection>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 12 },
  content: { gap: 16 },
  group: { gap: 6 },
  label: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  original: { color: colors.text, fontSize: 15, lineHeight: 23 },
  changed: { color: colors.dangerText, textDecorationLine: 'line-through' },
  suggestion: { padding: 12, borderRadius: radii.medium, backgroundColor: colors.brandSoft },
  corrected: { color: colors.brandText, fontSize: 16, lineHeight: 24, fontWeight: '800' },
  reasonHeading: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  reasonTitle: { color: colors.wordsText, fontSize: 15, fontWeight: '800' },
  explanation: { color: colors.text, fontSize: 14, lineHeight: 22 },
  actions: { gap: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
});
