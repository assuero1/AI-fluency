import { nativeLanguages, type NativeLanguageCode } from "@talkito/contracts";
import { useUiLanguage } from "@/i18n/LanguageProvider";
import { ApiRequestError } from "@/api/errors";
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { clearLearningScopeQueries } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { type LearningProfile, useLearningScope, useLearningSession } from '@/auth/learning-session';
import { signOutLearningSession } from '@/auth/session-cleanup';
import { useBilling } from '@/billing/use-billing';
import { getPremiumEntitlement } from '@/billing/policy';
import { useAutoplay } from '@/audio/use-autoplay';
import { clearScopedAudio } from '@/audio/session-audio';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { EmptyState } from '@/components/EmptyState';
import { LanguageFlag } from '@/components/LanguageFlag';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useFeedbackPreferences } from '@/features/gamification/preferences';
import { createExpoExportAdapter } from '@/features/profile/expo-export-adapter';
import { exportLearningData } from '@/features/profile/export-file';
import { withProfileLanguageSwitchLock } from '@/features/profile/language-switch-action';
import { adjustReminderHour } from '@/features/profile/logic';
import { createLatestNameSaveController } from '@/features/profile/name-autosave';
import { applyPreferenceToProfileCache, languageTransitionTarget, preferencesFromProfile, type ProfilePreferences } from '@/features/profile/preferences';
import { cancelDailyReminder, ReminderScheduleStatus, restoreDailyReminder, scheduleDailyReminder, sendTestReminder } from '@/notifications/reminder';
import { colors, radii } from '@/theme/tokens';

type Profile = LearningProfile;
type Preferences = ProfilePreferences;

const levels = ['Iniciante', 'Intermediário (B1)', 'Avançado'];
const dailyGoals = [5, 15, 30, 60];
const corrections = [
  ['Corrigir sempre', 'explica o erro durante a conversa'],
  ['Corrigir no final', 'mantém o fluxo mais natural'],
  ['Só quando eu pedir', 'modo conversa livre'],
] as const;

export function ProfileScreen() {
  const { t } = useUiLanguage();
  const [nativeDraft, setNativeDraft] = useState<NativeLanguageCode | null>(null);
  const scope = useLearningScope();
  const billing = useBilling();
  const premium = getPremiumEntitlement(billing.customerInfo);
  const autoplay = useAutoplay(scope);
  const { error: bootstrapError, isResolving, profileTransition, retryProfileCleanup, retryProfileResolution, runProfileTransition } = useLearningSession();
  const feedback = useFeedbackPreferences();
  const queryClient = useQueryClient();
  const query = useQuery({ ...learningQueryOptions(scope, learningKeys.profile, ({ signal }) => apiRequest<{ ok: true; profile: Profile }>('/api/profile', { signal })) });
  const [name, setName] = useState('');
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<ReminderScheduleStatus>('disabled');
  const [testingReminder, setTestingReminder] = useState(false);
  const hydratedProfileId = useRef<string | null>(null);
  const operationLock = useRef(false);
  const exportLock = useRef(false);
  const nameSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameOwner = scope ? `${scope.userId}:${scope.profileId}` : null;
  const [nameSaves] = useState(() => createLatestNameSaveController(async (value) => {
    await apiRequest('/api/profile', { method: 'PATCH', body: JSON.stringify({ name: value }) });
  }));
  const nameSave = useSyncExternalStore(nameSaves.subscribe, nameSaves.getSnapshot, nameSaves.getSnapshot);

  useEffect(() => () => {
    if (nameSaveTimer.current) clearTimeout(nameSaveTimer.current);
    nameSaves.reset();
  }, [nameSaves]);

  useEffect(() => () => {
    if (nameOwner) nameSaves.reset(nameOwner);
  }, [nameOwner, nameSaves]);

  useEffect(() => {
    const profile = query.data?.profile;
    const hydrationKey = scope ? `${scope.userId}:${profile?.user.activeLanguageId ?? ''}:${profile?.user.nativeLanguageCode ?? 'pt-BR'}:${profile?.user.languageSettingsVersion ?? 1}` : null;
    if (!profile || !hydrationKey || hydratedProfileId.current === hydrationKey) return;
    hydratedProfileId.current = hydrationKey;
    setNativeDraft(null);
    setName(profile.user.name);
    nameSaves.prime(hydrationKey, profile.user.name);
    const nextPreferences = preferencesFromProfile(profile);
    setPreferences(nextPreferences);
    const reminderHour = nextPreferences.reminderHour;
    void restoreDailyReminder(reminderHour)
      .then(setReminderStatus)
      .catch(() => setError(t('profile.reminderRestoreFailed')));
  }, [nameSaves, query.data?.profile, scope, t]);

  async function patch(path: '/api/profile' | '/api/preferences', body: Record<string, unknown>, rollback?: () => void) {
    setPending(true); setError(null); setNotice(null);
    try {
      try {
        await apiRequest(path, { method: 'PATCH', body: JSON.stringify(body) });
      } catch (requestError) {
        rollback?.();
        setError(requestError instanceof Error ? requestError.message : t('profile.screenSaveFailed'));
        return false;
      }
      let refreshFailed = false;
      try {
        const refreshed = await query.refetch();
        refreshFailed = Boolean(refreshed.error);
      } catch {
        refreshFailed = true;
      }
      setNotice(refreshFailed ? t('profile.savedOffline') : t('profile.saved'));
      return true;
    } finally { setPending(false); }
  }

  async function saveName(value: string) {
    const clean = value.trim();
    if (!clean || !nameOwner || profileTransition.blocking) return;
    if (!nameSaves.isDirty(nameOwner, clean)) return;
    setError(null); setNotice(null);
    try {
      await nameSaves.submit(nameOwner, clean);
      const latest = nameSaves.getSnapshot();
      if (latest.ownerId === nameOwner && latest.savedValue === clean) {
        setNotice(t('profile.saved'));
        void query.refetch();
      } else if (latest.ownerId === nameOwner && latest.status === 'error' && latest.error) {
        setError(latest.error.message === 'Não foi possível salvar o nome.' ? t('profile.nameSaveFailed') : latest.error.message);
      }
    } catch (saveError) {
      const latest = nameSaves.getSnapshot();
      if (latest.ownerId === nameOwner && latest.status === 'error' && latest.error === saveError) {
        setError(saveError instanceof Error && saveError.message !== 'Não foi possível salvar o nome.' ? saveError.message : t('profile.nameSaveFailed'));
      }
    }
  }

  function changeName(value: string) {
    setName(value);
    if (nameSaveTimer.current) clearTimeout(nameSaveTimer.current);
    nameSaveTimer.current = setTimeout(() => void saveName(value), 800);
  }

  function blurName() {
    if (nameSaveTimer.current) clearTimeout(nameSaveTimer.current);
    nameSaveTimer.current = null;
    void saveName(name);
  }

  function savePreference(next: Partial<Preferences>) {
    if (!preferences || pending || operationLock.current || profileTransition.blocking) return;
    operationLock.current = true;
    const previous = preferences;
    const optimistic = { ...preferences, ...next };
    const cached = scope ? queryClient.getQueryData<{ ok: true; profile: Profile }>(learningKeys.profile(scope)) : undefined;
    setPreferences(optimistic);
    if (scope && cached?.profile.activeProfile) queryClient.setQueryData(learningKeys.profile(scope), {
      ...cached,
      profile: applyPreferenceToProfileCache(cached.profile, next),
    });
    void patch('/api/preferences', next, () => {
      setPreferences(previous);
      if (scope && cached) queryClient.setQueryData(learningKeys.profile(scope), cached);
    }).finally(() => { operationLock.current = false; });
  }

  async function switchLanguage(profileId: string) {
    if (!scope || pending || operationLock.current || profileTransition.blocking || profileId === scope.profileId) return;
    const cached = queryClient.getQueryData<{ ok: true; profile: Profile }>(learningKeys.profile(scope));
    const selected = cached ? languageTransitionTarget(cached.profile, profileId) : null;
    if (!cached || !selected) return;
    await withProfileLanguageSwitchLock(operationLock, setPending, async () => {
      setError(null); setNotice(null);
      try {
        await runProfileTransition(
          async () => {
            await apiRequest('/api/profile', { method: 'PATCH', body: JSON.stringify({ activeLanguageId: profileId }) });
            return { expectedProfileId: profileId };
          },
          {
            previousScope: scope,
            afterPublish: async () => {
              await clearScopedAudio(scope);
              await clearLearningScopeQueries(queryClient, scope);
            },
          },
        );
        setNotice(t('profile.languageChanged'));
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : t('profile.languageFailed'));
      }
    });
  }

  async function saveNativeLanguage() {
    const profile = query.data?.profile;
    if (!scope || !profile || !nativeDraft || pending) return;
    await withProfileLanguageSwitchLock(operationLock, setPending, async () => {
      setError(null); setNotice(null);
      try {
        await runProfileTransition(async () => {
          const result = await apiRequest<{ nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number }>('/api/profile', {
            method: 'PATCH', body: JSON.stringify({ nativeLanguageCode: nativeDraft, expectedLanguageSettingsVersion: profile.user.languageSettingsVersion ?? 1 }),
          });
          return { expectedProfileId: profile.user.activeLanguageId, expectedLanguageContext: result };
        }, { previousScope: scope, afterPublish: () => clearLearningScopeQueries(queryClient, scope) });
        setNativeDraft(null);
        setNotice(t('profile.nativeLanguageSaved'));
      } catch (requestError) {
        if (requestError instanceof ApiRequestError && requestError.code === 'language_settings_conflict') {
          setNativeDraft(null);
          await query.refetch();
          setError(t('profile.languageConflict'));
        } else setError(requestError instanceof Error ? requestError.message : t('profile.nativeLanguageFailed'));
      }
    });
  }

  async function saveReminder(reminderHour: number | null) {
    if (!preferences || pending || operationLock.current || profileTransition.blocking) return;
    operationLock.current = true;
    const previousHour = preferences.reminderHour;
    let localChanged = false;
    setPending(true); setError(null); setNotice(null);
    try {
      const status = reminderHour === null
        ? await cancelDailyReminder().then(() => 'disabled' as const)
        : await scheduleDailyReminder(reminderHour, true);
      if (status === 'permission-denied') {
        setReminderStatus(status);
        setError(t('profile.notificationPermission'));
        return;
      }
      localChanged = true;
      await apiRequest('/api/preferences', { method: 'PATCH', body: JSON.stringify({ reminderHour }) });
      setPreferences({ ...preferences, reminderHour });
      setReminderStatus(status);
      setNotice(reminderHour === null ? t('profile.reminderOff') : t('profile.reminderScheduled', { time: `${String(reminderHour).padStart(2, '0')}:00` }));
      void query.refetch();
    } catch (requestError) {
      if (localChanged) void restoreDailyReminder(previousHour);
      setError(requestError instanceof Error ? requestError.message : t('profile.reminderFailed'));
    } finally { setPending(false); operationLock.current = false; }
  }

  async function testReminder() {
    setTestingReminder(true); setError(null); setNotice(null);
    try {
      const status = await sendTestReminder();
      setReminderStatus(status);
      if (status === 'permission-denied') setError(t('profile.notificationBlocked'));
      else setNotice(t('profile.notificationSent'));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t('profile.notificationFailed'));
    } finally { setTestingReminder(false); }
  }

  async function signOut() {
    await signOutLearningSession(queryClient);
  }

  async function exportData() {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(true); setError(null); setNotice(null);
    try {
      const data = await apiRequest<Record<string, unknown>>('/api/export');
      const languageCode = typeof data.language === 'object' && data.language && 'code' in data.language && typeof data.language.code === 'string' ? data.language.code : undefined;
      const result = await exportLearningData(data, createExpoExportAdapter(), { languageCode });
      if (result.status === 'presented') setNotice(t('profile.dataReady'));
    } catch (requestError) {
      setError(requestError instanceof Error && requestError.message === 'O compartilhamento de arquivos não está disponível neste aparelho.' ? t('ma.profile.sharingUnavailable') : requestError instanceof Error ? requestError.message : t('profile.exportFailed'));
    } finally { setExporting(false); exportLock.current = false; }
  }

  const profile = query.data?.profile;
  if (profileTransition.blocking) {
    const retrying = profileTransition.phase === 'publishing-scope' || profileTransition.phase === 'mutating';
    return <SafeAreaView style={styles.center}><EmptyState centered description={profileTransition.error?.message ?? t('profile.savedResolve')} talkitoIcon="languages" title={t("profile.confirmActive")}><ActionButton busy={retrying} busyLabel={t("profile.screenConfirming")} disabled={retrying} label={t("profile.retryConfirm")} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  }
  if (!scope && bootstrapError) return <SafeAreaView style={styles.center}><EmptyState centered description={bootstrapError.message} talkitoIcon="alert-badge" title={t("profile.screenUnavailable")}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  if (!scope && !isResolving) return <SafeAreaView style={styles.center}><EmptyState centered description={t("profile.resolveFailed")} talkitoIcon="alert-badge" title={t("profile.screenUnavailable")}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        <View><Text style={styles.title}>{t("nav.profile")}</Text><Text style={styles.subtitle}>{t("profile.subtitle")}</Text></View>
        {!scope || query.isLoading ? <View style={styles.loading}><ActivityIndicator color={colors.brand} /><Text style={styles.muted}>{t("profile.loading")}</Text></View> : null}
        {query.error ? <><Notice error text={query.error.message} /><ActionButton compact label={t('common.retry')} onPress={() => void query.refetch()} variant="outline" /></> : null}
        {profileTransition.cleanupPhase !== 'idle' ? <View style={styles.cleanupNotice}><Notice error={Boolean(profileTransition.cleanupError)} text={profileTransition.cleanupError ? t('profile.cleanupFailed') : t('profile.cleanupPending')} /><ActionButton compact label={profileTransition.cleanupError ? t('profile.retryCleanup') : t('profile.finishCleanup')} onPress={() => void retryProfileCleanup()} variant="outline" /></View> : null}
        {profile && preferences ? <>
          <View style={styles.identityCard}><View style={styles.avatar}><TalkitoIcon name="user-round" size={54} /></View><View style={styles.flex}><Text style={styles.label}>{t("onboarding.name")} {nameSave.ownerId === nameOwner && nameSave.status === 'saving' ? ` · ${t('profile.nameSaving')}` : nameSave.ownerId === nameOwner && nameSave.status === 'saved' ? ` · ${t('profile.nameSaved')}` : ''}</Text><TextInput autoComplete="name" maxLength={80} onBlur={blurName} onChangeText={changeName} placeholder={t("onboarding.name")} style={styles.input} value={name} /><Text style={styles.meta}>{profile.activeProfile ? targetLabel(profile.activeProfile.languageCode, profile.activeProfile.languageName, t) : t('ma.profile.unknownLanguage')} · {profile.activeProfile ? levelLabel(profile.activeProfile.level, t) : t('ma.profile.unknownLevel')}</Text></View></View>

          <Section title={t('profile.nativeLanguage')}><View style={styles.wrap}>{nativeLanguages.map(option => <ChoicePill key={option.code} disabled={pending || !(profile.capabilities?.nativeLanguages ?? ['pt-BR']).includes(option.code)} label={option.name} selected={option.code === (nativeDraft ?? profile.user.nativeLanguageCode ?? 'pt-BR')} onPress={() => setNativeDraft(option.code)} />)}</View><Text style={styles.helper}>{t('profile.languagePreservesProgress')}</Text><ActionButton compact disabled={pending || !nativeDraft || nativeDraft === (profile.user.nativeLanguageCode ?? 'pt-BR')} label={t('common.save')} onPress={() => void saveNativeLanguage()} /></Section>
          {profile.languageProfiles.length ? <Section title={t("profile.activeLanguage")}><View style={styles.wrap}>{profile.languageProfiles.map((language) => <ChoicePill disabled={pending} key={language.id} label={`${targetLabel(language.languageCode, language.languageName, t)} · ${levelLabel(language.level, t)}`} languageCode={language.languageCode} selected={language.id === profile.user.activeLanguageId} onPress={() => void switchLanguage(language.id)} />)}</View><ActionButton compact disabled={pending} icon={<TalkitoIcon name="plus" size={18} />} label={t("profile.addLanguage")} onPress={() => router.push({ pathname: '/onboarding', params: { mode: 'language' } })} variant="outline" /></Section> : null}
          {profile.activeProfile ? <Section title={t("profile.levelQuestion")}><View style={styles.wrap}>{levels.map((level) => <ChoicePill disabled={pending} key={level} label={t(level === 'Iniciante' ? 'choice.level.beginner' : level === 'Intermediário (B1)' ? 'choice.level.intermediate' : 'choice.level.advanced')} selected={preferences.level === level} onPress={() => savePreference({ level })} />)}</View></Section> : null}
          <Section title={t("profile.dailyGoal")}><View style={styles.wrap}>{dailyGoals.map((minutes) => <ChoicePill disabled={pending} key={minutes} label={`${minutes} min`} selected={preferences.dailyGoalMinutes === minutes} onPress={() => savePreference({ dailyGoalMinutes: minutes })} />)}</View><Text style={styles.helper}>{t("profile.everyPractice")}</Text></Section>
          <Section title={t("profile.reminder")}>
            <ToggleRow disabled={pending} label={t("profile.enableReminder")} value={preferences.reminderHour !== null} onChange={(enabled) => void saveReminder(enabled ? 20 : null)} />
            {preferences.reminderHour !== null ? <View style={styles.reminderRow}><Pressable accessibilityLabel={t("profile.decreaseReminder")} disabled={pending} onPress={() => void saveReminder(adjustReminderHour(preferences.reminderHour!, -1))} style={styles.hourButton}><Text style={styles.hourButtonText}>−</Text></Pressable><View style={styles.hourValue}><Text style={styles.hourText}>{String(preferences.reminderHour).padStart(2, '0')}:00</Text><Text style={styles.meta}>{t("profile.localTime")}</Text></View><Pressable accessibilityLabel={t("profile.increaseReminder")} disabled={pending} onPress={() => void saveReminder(adjustReminderHour(preferences.reminderHour!, 1))} style={styles.hourButton}><TalkitoIcon color="#417C00" name="plus" size={23} /></Pressable></View> : null}
            <Text style={styles.helper}>{reminderStatus === 'scheduled' ? t('profile.reminderSkip') : t('profile.reminderChoose')}</Text>
            {preferences.reminderHour !== null && reminderStatus === 'scheduled' ? <Pressable accessibilityRole="button" disabled={testingReminder || pending} onPress={() => void testReminder()} style={styles.testReminderButton}>{testingReminder ? <ActivityIndicator color="#417C00" /> : <Text style={styles.testReminderText}>{t("profile.testNotification")}</Text>}</Pressable> : null}
            {reminderStatus === 'permission-denied' && preferences.reminderHour !== null ? <View style={styles.permissionCard}><Text style={styles.permissionText}>{t("profile.androidBlocked")}</Text><View style={styles.permissionActions}><Pressable onPress={() => void Linking.openSettings()} style={styles.settingsButton}><Text style={styles.settingsButtonText}>{t("profile.openSettings")}</Text></Pressable><Pressable disabled={pending} onPress={() => void saveReminder(preferences.reminderHour)} style={styles.retryPermissionButton}><Text style={styles.retryPermissionText}>{t('ma.profile.tryEnable')}</Text></Pressable></View></View> : null}
          </Section>
          <Section title={t("profile.correctionQuestion")}>{corrections.map(([value]) => <Pressable disabled={pending} key={value} onPress={() => savePreference({ correctionStyle: value })} style={[styles.option, preferences.correctionStyle === value && styles.activeOption]}><View style={styles.check}>{preferences.correctionStyle === value ? <TalkitoIcon name="check-stamp" size={22} /> : <View style={styles.unchecked} />}</View><View style={styles.flex}><Text style={styles.optionTitle}>{t(value === 'Corrigir sempre' ? 'choice.correction.always' : value === 'Corrigir no final' ? 'choice.correction.end' : 'choice.correction.request')}</Text><Text style={styles.meta}>{t(value === 'Corrigir sempre' ? 'profile.correctionAlwaysDescription' : value === 'Corrigir no final' ? 'profile.correctionEndDescription' : 'profile.correctionRequestDescription')}</Text></View></Pressable>)}</Section>
          <Section title={t("profile.voiceReading")}><ToggleRow disabled={pending || !preferences.audioEnabled} label={t("profile.autoplay")} value={autoplay.enabled} onChange={(value) => { void autoplay.save(value).catch(() => setError(t('profile.autoplayFailed'))); }} /><Text style={styles.muted}>{t("profile.autoplayDescription")}</Text><ToggleRow disabled={pending} label={t("profile.aiAudio")} value={preferences.audioEnabled} onChange={(value) => savePreference({ audioEnabled: value, ...(!value && !preferences.transcriptEnabled ? { transcriptEnabled: true } : {}) })} /><ToggleRow disabled={pending} label={t("profile.showTranscript")} value={preferences.transcriptEnabled} onChange={(value) => savePreference({ transcriptEnabled: value, ...(!value && !preferences.audioEnabled ? { audioEnabled: true } : {}) })} /></Section><Section title={t("profile.memory")}><ToggleRow disabled={pending} label={t("profile.calendarMemory")} value={preferences.calendarMemoryEnabled} onChange={(value) => savePreference({ calendarMemoryEnabled: value })} /></Section>
          <Section title={t("profile.soundHaptics")}><ToggleRow disabled={pending} label={t("profile.sound")} value={feedback.preferences.soundEnabled} onChange={(value) => void feedback.save({ soundEnabled: value })} /><ToggleRow disabled={pending} label={t("profile.haptics")} value={feedback.preferences.hapticsEnabled} onChange={(value) => void feedback.save({ hapticsEnabled: value })} /></Section>
          {pending ? <View style={styles.saving}><ActivityIndicator color={colors.brandDeep} /><Text style={styles.muted}>{t("profile.saving")}</Text></View> : null}
          {notice ? <Notice text={notice} /> : null}{error ? <Notice error text={error} /> : null}
          <Section title={t("profile.data")}>
            <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL('https://talkito-mu.vercel.app/privacidade').catch(() => setError(t('profile.privacyFailed'))); }} style={styles.accountRow}><Text style={styles.optionTitle}>{t("profile.privacy")}</Text><TalkitoIcon color={colors.muted} name="chevron-right" size={20} /></Pressable>
            <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL('https://talkito-mu.vercel.app/excluir-conta').catch(() => setError(t('profile.deletePageFailed'))); }} style={styles.accountRow}><Text style={styles.optionTitle}>{t("profile.deleteAccount")}</Text><TalkitoIcon color={colors.muted} name="chevron-right" size={20} /></Pressable>
            <Pressable disabled={exporting} onPress={() => void exportData()} style={styles.accountRow}><View style={styles.accountLabel}><TalkitoIcon name="download" size={20} /><Text style={styles.optionTitle}>{t("profile.export")}</Text></View>{exporting ? <ActivityIndicator color={colors.brandDeep} /> : <Text style={styles.jsonLabel}>JSON</Text>}</Pressable>
          </Section>
          <Section title={t("profile.navigationAccount")}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/subscription')} style={styles.accountRow}><View style={styles.accountLabel}><View style={styles.flex}><Text style={styles.optionTitle}>{t("profile.premium")}</Text><Text style={styles.meta}>{premium ? billing.mode === 'test' ? t('profile.testPremium') : t('profile.storeSubscription') : t('profile.viewPlans')}</Text></View></View><TalkitoIcon color={colors.muted} name="chevron-right" size={20} /></Pressable>
            <Pressable onPress={() => router.push('/calendar')} style={styles.accountRow}><View style={styles.accountLabel}><TalkitoIcon name="calendar-desk" size={44} /><Text style={styles.optionTitle}>{t("profile.calendar")}</Text></View><TalkitoIcon color={colors.muted} name="chevron-right" size={20} /></Pressable>
            <Pressable onPress={() => router.push('/achievements')} style={styles.accountRow}><View style={styles.accountLabel}><TalkitoIcon name="trophy" size={44} /><Text style={styles.optionTitle}>{t("profile.achievements")}</Text></View><TalkitoIcon color={colors.muted} name="chevron-right" size={20} /></Pressable>
            <Pressable onPress={() => void signOut()} style={styles.logout}><Text style={styles.logoutText}>{t("profile.signOut")}</Text></Pressable>
          </Section>
        </> : null}
      </ScrollView>
      <AppBottomNav active="profile" />

    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) { const { t } = useUiLanguage(); return <CollapsibleSection title={title} defaultOpen={[t("profile.activeLanguage"), t("profile.voiceReading"), t("profile.navigationAccount")].includes(title)}>{children}</CollapsibleSection>; }
function targetLabel(code: string, fallback: string, t: ReturnType<typeof useUiLanguage>['t']) { const keys = { EN: 'language.en', ES: 'language.es', FR: 'language.fr', IT: 'language.it', JA: 'language.ja', ZH: 'language.zh', HI: 'language.hi' } as const; const normalized = code.toUpperCase(); return normalized in keys ? t(keys[normalized as keyof typeof keys]) : fallback; }
function levelLabel(level: string, t: ReturnType<typeof useUiLanguage>['t']) { return level.startsWith('Iniciante') ? t('choice.level.beginner') : level.startsWith('Intermediário') ? t('choice.level.intermediate') : level.startsWith('Avançado') ? t('choice.level.advanced') : level; }
function ChoicePill({ label, languageCode, selected, disabled, onPress }: { label: string; languageCode?: string; selected: boolean; disabled: boolean; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={[styles.pill, languageCode && styles.languagePill, selected && styles.activePill]}>{languageCode ? <LanguageFlag code={languageCode} size={28} /> : null}<Text style={[styles.pillText, selected && styles.activePillText]}>{label}</Text></Pressable>; }
function ToggleRow({ label, value, disabled = false, onChange }: { label: string; value: boolean; disabled?: boolean; onChange: (value: boolean) => void }) { return <View style={styles.toggleRow}><Text style={styles.optionTitle}>{label}</Text><Switch disabled={disabled} onValueChange={onChange} thumbColor="#FFFFFF" trackColor={{ false: colors.track, true: colors.brand }} value={value} /></View>; }
function Notice({ text, error = false }: { text: string; error?: boolean }) { return <View style={[styles.notice, error && styles.errorNotice]}><Text style={[styles.noticeText, error && styles.errorText]}>{text}</Text></View>; }

const styles = StyleSheet.create({
  languagePill: { flexDirection: 'row', gap: 6 },
  safe: { flex: 1, backgroundColor: colors.background }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 30, gap: 20 }, title: { color: colors.text, fontSize: 28, fontWeight: '900' }, subtitle: { color: colors.muted, fontSize: 16, marginTop: 3 }, loading: { paddingVertical: 48, alignItems: 'center', gap: 12 }, muted: { color: colors.muted }, cleanupNotice: { gap: 8 }, identityCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large }, avatar: { width: 54, height: 54, alignItems: 'center', justifyContent: 'center', borderRadius: 27, backgroundColor: colors.brandSoft }, flex: { flex: 1 }, label: { color: colors.muted, fontSize: 12, fontWeight: '800' }, input: { minHeight: 48, paddingVertical: 4, color: colors.text, fontSize: 20, fontWeight: '900', borderBottomWidth: 1, borderBottomColor: colors.lineDeep }, meta: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 4 }, section: { gap: 11, padding: 16, borderRadius: radii.large, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface }, sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '900' }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, pill: { minHeight: 48, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line }, activePill: { backgroundColor: colors.brandSoft, borderColor: colors.brand }, pillText: { color: colors.muted, fontWeight: '800' }, activePillText: { color: colors.brandText }, helper: { color: colors.muted, fontSize: 12, lineHeight: 18 }, option: { minHeight: 70, flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium }, activeOption: { backgroundColor: colors.brandSoft, borderColor: colors.brand }, check: { width: 25, alignItems: 'center', justifyContent: 'center' }, unchecked: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.lineDeep }, optionTitle: { color: colors.text, fontSize: 15, fontWeight: '900' }, toggleRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, reminderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 5 }, hourButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.brandSoft, borderWidth: 2, borderColor: colors.brand }, hourButtonText: { color: colors.brandText, fontSize: 27, fontWeight: '900' }, hourValue: { minWidth: 100, alignItems: 'center' }, hourText: { color: colors.text, fontSize: 25, fontWeight: '900' }, testReminderButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.brandSoft, borderWidth: 2, borderColor: colors.brand }, testReminderText: { color: colors.brandText, fontWeight: '900' }, permissionCard: { gap: 10, padding: 13, borderRadius: radii.medium, backgroundColor: colors.dangerSoft }, permissionText: { color: colors.danger, fontSize: 13, fontWeight: '800', lineHeight: 19 }, permissionActions: { flexDirection: 'row', gap: 8 }, settingsButton: { flex: 1.25, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, backgroundColor: colors.danger }, settingsButtonText: { color: '#FFFFFF', fontWeight: '900', fontSize: 12 }, retryPermissionButton: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, borderWidth: 2, borderColor: colors.danger }, retryPermissionText: { color: colors.danger, fontWeight: '900', fontSize: 12 }, saving: { flexDirection: 'row', alignItems: 'center', gap: 9, justifyContent: 'center' }, notice: { padding: 13, borderRadius: radii.small, backgroundColor: colors.brandSoft }, noticeText: { color: colors.brandText, fontWeight: '800' }, errorNotice: { backgroundColor: colors.dangerSoft }, errorText: { color: colors.danger }, accountRow: { minHeight: 55, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, accountLabel: { minWidth: 0, flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }, jsonLabel: { color: colors.brandText, fontWeight: '900' }, dangerRow: { minHeight: 68, paddingHorizontal: 14, flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: colors.dangerSoft, borderBottomWidth: 1, borderBottomColor: colors.danger }, dangerTitle: { color: colors.danger, fontSize: 15, fontWeight: '900' }, logout: { minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 5, borderRadius: radii.medium, borderWidth: 2, borderColor: colors.danger }, logoutText: { color: colors.danger, fontWeight: '800' }, modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(29, 24, 18, 0.48)' }, modalCard: { padding: 22, paddingBottom: 30, gap: 14, backgroundColor: colors.background, borderTopLeftRadius: 26, borderTopRightRadius: 26 }, modalTitle: { color: colors.text, fontSize: 23, fontWeight: '900' }, modalBody: { color: colors.muted, fontSize: 14, lineHeight: 21 }, confirmLabel: { color: colors.text, fontSize: 14, fontWeight: '800' }, confirmPhrase: { color: colors.danger, fontSize: 18, fontWeight: '900', letterSpacing: 0.6 }, confirmInput: { minHeight: 50, paddingHorizontal: 14, color: colors.text, fontSize: 16, fontWeight: '800', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.lineDeep, borderRadius: radii.medium }, modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 }, cancelButton: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, borderWidth: 2, borderColor: colors.lineDeep }, cancelText: { color: colors.text, fontWeight: '900' }, deleteButton: { flex: 1.4, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.danger }, disabledButton: { opacity: 0.42 }, deleteButtonText: { color: '#FFFFFF', fontWeight: '900' },
});
