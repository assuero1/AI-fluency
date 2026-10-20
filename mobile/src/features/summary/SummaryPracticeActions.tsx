import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { router, useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { invalidateLearning } from '@/api/invalidate-learning';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { createPracticeNavigationController, type PracticeNavigationState } from '@/features/practice-navigation-controller';
import { colors, radii } from '@/theme/tokens';
import { buildSummaryPracticeActions } from './contract';
import { useUiLanguage } from '@/i18n/LanguageProvider';

type Props = { words: { id: string }[] };

export function SummaryPracticeActions({ words }: Props) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const queryClient = useQueryClient();
  const actions = buildSummaryPracticeActions(words);
  const count = actions.flashcards.wordIds.length;
  const [practiceState, setPracticeState] = useState<PracticeNavigationState>({ busyKey: null, error: null });
  const practiceController = useMemo(() => createPracticeNavigationController(setPracticeState, (error) => error instanceof Error ? error.message : t('ml.summary.practiceFailed')), [t]);

  useFocusEffect(useCallback(() => {
    practiceController.focus();
    return () => practiceController.blur();
  }, [practiceController]));

  if (!count) return null;

  async function startFlashcards() {
    await practiceController.run('flashcards', async () => {
      await apiRequest('/api/practice/flashcards', { method: 'POST', body: JSON.stringify(actions.flashcards) });
      if (scope) await invalidateLearning(queryClient, scope, ['flashcards']);
      return true;
    }, () => router.push({ pathname: '/flashcards', params: { autoResume: '1' } }));
  }

  return (
    <View style={styles.card}>
      <View style={styles.copyRow}>
        <TalkitoIcon name="brain" size={36} />
        <Text style={styles.copy}><Text style={styles.emphasis}>{t('ml.summary.reinforceCount', { count })}</Text>{' '}{t('ml.summary.reinforceDescription')}</Text>
      </View>
      <ActionButton
        busy={practiceState.busyKey === 'flashcards'}
        busyLabel={t('review.buildingShort')}
        errorMessage={practiceState.error ?? undefined}
        fullWidth
        icon={<TalkitoIcon name="brain" size={28} />}
        label={t('ml.summary.fixCount', { count })}
        onPress={() => void startFlashcards()}
        section="words"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 18, borderRadius: radii.large, backgroundColor: colors.wordsSoft, borderWidth: 2, borderColor: '#D5B8FF' },
  copyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  copy: { flex: 1, color: colors.muted, lineHeight: 21 },
  emphasis: { color: colors.text, fontWeight: '900' },
});
