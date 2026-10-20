import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { clearLearningScopeQueries } from '@/api/invalidate-learning';
import type { LearningScope } from '@/api/query-keys';
import { useLearningScope, useLearningSession, type LearningProfile } from '@/auth/learning-session';
import { clearScopedAudio } from '@/audio/session-audio';
import { ActionButton } from '@/components/ActionButton';
import { EmptyState } from '@/components/EmptyState';
import { LanguageFlag } from '@/components/LanguageFlag';
import { LoadingState } from '@/components/LoadingState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import {
  buildLanguageSelectionPayload,
  initialLanguageSelection,
  onboardingLanguages,
  onboardingLevels,
  savedLevelForLanguage,
} from '@/features/onboarding/form';
import { colors, radii } from '@/theme/tokens';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import type { UiMessageKey } from '@talkito/contracts';

const languageKeys = { EN: 'language.en', ES: 'language.es', FR: 'language.fr', IT: 'language.it', JA: 'language.ja', ZH: 'language.zh', HI: 'language.hi' } as const;
const languageMetaKeys = { EN: 'language.meta.en', ES: 'language.meta.es', FR: 'language.meta.fr', IT: 'language.meta.it', JA: 'language.meta.ja', ZH: 'language.meta.zh', HI: 'language.meta.hi' } as const;
function levelKey(level: string): UiMessageKey { return level === 'Iniciante' ? 'choice.level.beginner' : level === 'Avançado' ? 'choice.level.advanced' : 'choice.level.intermediate'; }

export function LanguageSelectionScreen() {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const { error, isResolving, profile: bootstrap, profileTransition, retryProfileResolution } = useLearningSession();
  const profile = bootstrap?.profile;
  const active = profile?.activeProfile;

  if (profileTransition.blocking) {
    const busy = profileTransition.phase === 'mutating' || profileTransition.phase === 'publishing-scope';
    return <SafeAreaView style={styles.center}><EmptyState centered description={profileTransition.error?.message ?? t('profile.savedResolve')} talkitoIcon="languages" title={t('profile.confirmActive')}><ActionButton busy={busy} busyLabel={t('profile.screenConfirming')} disabled={busy} label={t('profile.retryConfirm')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  }
  if (!profile && error) return <SafeAreaView style={styles.center}><EmptyState centered description={error.message} talkitoIcon="alert-badge" title={t('profile.screenUnavailable')}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  if (!profile && isResolving) return <LoadingState note={t('ma.languageSelection.savedLevels')} title={t('ma.languageSelection.preparing')} />;
  if (!profile) return <SafeAreaView style={styles.center}><EmptyState centered description={t('ma.languageSelection.loadFailed')} talkitoIcon="alert-badge" title={t('profile.screenUnavailable')}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  if (!active || !scope) return <SafeAreaView style={styles.center}><EmptyState centered description={t('ma.languageSelection.finishOnboarding')} talkitoIcon="languages" title={t('ma.languageSelection.unavailable')}><ActionButton label={t('common.back')} onPress={() => router.replace('/home')} variant="outline" /></EmptyState></SafeAreaView>;

  return <LanguageSelectionForm active={active} key={active.id} profile={profile} scope={scope} />;
}

function LanguageSelectionForm({ active, profile, scope }: {
  active: NonNullable<LearningProfile['activeProfile']>;
  profile: LearningProfile;
  scope: LearningScope;
}) {
  const { t, nativeLanguageCode } = useUiLanguage();
  const { profileTransition, runProfileTransition } = useLearningSession();
  const queryClient = useQueryClient();
  const initial = initialLanguageSelection(active);
  const [languageIndex, setLanguageIndex] = useState(initial.languageIndex);
  const [level, setLevel] = useState(initial.level);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function selectLanguage(index: number) {
    setLanguageIndex(index);
    setLevel(savedLevelForLanguage(onboardingLanguages[index].code, profile.languageProfiles, level));
  }

  async function save() {
    if (saving || profileTransition.blocking) return;
    setSaving(true);
    setError(null);
    try {
      await runProfileTransition(async () => {
        const result = await apiRequest<{ ok: true; profile: { id: string } }>('/api/onboarding', {
          method: 'POST',
          body: JSON.stringify(buildLanguageSelectionPayload({
            language: onboardingLanguages[languageIndex],
            level,
            timezone: profile.user.timezone,
            initialProfile: active,
          })),
        });
        return { expectedProfileId: result.profile.id };
      }, {
        previousScope: scope,
        beforePublish: () => router.replace('/home'),
        afterPublish: async () => {
          await clearScopedAudio(scope);
          await clearLearningScopeQueries(queryClient, scope);
        },
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t('profile.languageFailed'));
    } finally {
      setSaving(false);
    }
  }

  const selected = onboardingLanguages[languageIndex];
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}><TalkitoIcon name="chevron-left" size={20} /><Text style={styles.backText}>{t('ma.languageSelection.backHome')}</Text></Pressable>
        <ScreenHeader subtitle={t('ma.languageSelection.description')} title={t('ma.languageSelection.choose')} />
        <View accessibilityLabel={t('ma.languageSelection.target')} style={styles.choiceList}>{onboardingLanguages.map((item, index) => {
          if (item.code.toLowerCase() === nativeLanguageCode && !profile.languageProfiles.some(saved => saved.languageCode === item.code)) return null;
          const selectedLanguage = index === languageIndex;
          return <Pressable accessibilityRole="button" accessibilityState={{ selected: selectedLanguage }} key={item.code} onPress={() => selectLanguage(index)} style={[styles.choice, selectedLanguage && styles.choiceActive]}><LanguageFlag code={item.code} /><View style={styles.flex}><Text style={styles.choiceTitle}>{t(languageKeys[item.code])}</Text><Text style={styles.meta}>{item.code === active.languageCode ? t('ma.languageSelection.current') : profile.languageProfiles.some((saved) => saved.languageCode === item.code) ? t('ma.languageSelection.studied') : t('ma.languageSelection.new')} · {t(languageMetaKeys[item.code])}</Text></View>{selectedLanguage ? <TalkitoIcon name="check-stamp" size={32} /> : null}</Pressable>;
        })}</View>
        <View style={styles.section}><Text style={styles.sectionTitle}>{t('onboarding.levelPrompt')}</Text><View style={styles.levels}>{onboardingLevels.map((option) => <Pressable accessibilityRole="button" accessibilityState={{ selected: option === level }} key={option} onPress={() => setLevel(option)} style={[styles.level, option === level && styles.levelActive]}><Text style={[styles.levelText, option === level && styles.levelTextActive]}>{t(levelKey(option))}</Text></Pressable>)}</View></View>
        <ActionButton busy={saving} busyLabel={t('ma.languageSelection.switching')} errorMessage={error ?? undefined} fullWidth label={t('ma.languageSelection.use', { language: t(languageKeys[selected.code]) })} onPress={() => void save()} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: 22, padding: 24, paddingBottom: 40 },
  back: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5 },
  backText: { color: colors.text, fontSize: 14, fontWeight: '800' },
  choiceList: { gap: 10 },
  choice: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 2, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface },
  choiceActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  flex: { minWidth: 0, flex: 1 },
  choiceTitle: { color: colors.text, fontSize: 16, fontWeight: '900' },
  meta: { marginTop: 3, color: colors.muted, lineHeight: 19 },
  section: { gap: 12 },
  sectionTitle: { color: colors.text, fontSize: 20, fontWeight: '900' },
  levels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  level: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 13, borderWidth: 2, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface },
  levelActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  levelText: { color: colors.muted, fontWeight: '800' },
  levelTextActive: { color: colors.brandText },
});
