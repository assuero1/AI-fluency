import { nativeLanguages, normalizeNativeLanguage, interfaceLocaleFor, translateUi, type NativeLanguageCode, type UiMessageKey, type UiTranslationArgs } from "@talkito/contracts";
import { useRef, useState } from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View} from 'react-native';
import { Mascot } from '@/components/Mascot';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { AppText as Text } from '@/components/AppText';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { useLearningSession } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { EmptyState } from '@/components/EmptyState';
import { LanguageFlag } from '@/components/LanguageFlag';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { createConversationStartController } from '@/features/home/contract';
import { buildOnboardingPayload, onboardingLanguages as languages, onboardingLevels as levels } from '@/features/onboarding/form';
import { colors, radii } from '@/theme/tokens';

const goals = [
  'Falar com mais naturalidade em situações reais.',
  'Melhorar conversas de trabalho e reuniões.',
  'Viajar com mais confiança.',
  'Aumentar vocabulário e corrigir erros recorrentes.',
] as const;
const correctionOptions = ['Corrigir sempre', 'Corrigir no final', 'Só quando eu pedir'] as const;

export function OnboardingScreen() {
  const { profile: bootstrapProfile, error: bootstrapError, profileTransition, retryProfileResolution, runProfileTransition } = useLearningSession();
  const { completed, firstName: completedFirstName } = useLocalSearchParams<{ completed?: string; firstName?: string }>();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const account = bootstrapProfile?.profile.user;
  const capabilities = bootstrapProfile?.profile.capabilities;
  const [nativeDraft, setNativeDraft] = useState<NativeLanguageCode | null>(null);
  const suggestedNativeLanguage = bootstrapProfile?.profile.activeProfile
    ? normalizeNativeLanguage(account?.nativeLanguageCode)
    : normalizeNativeLanguage(Intl.DateTimeFormat().resolvedOptions().locale);
  const nativeChoices = capabilities?.nativeLanguages ?? ['pt-BR'];
  const nativeLanguageCode = nativeDraft ?? (nativeChoices.includes(suggestedNativeLanguage) ? suggestedNativeLanguage : 'pt-BR');
  const locale = interfaceLocaleFor(nativeLanguageCode);
  const t = <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => translateUi(locale, key, ...args);
  const [languageIndex, setLanguageIndex] = useState(nativeLanguageCode === 'en' ? 1 : 0);
  const selectedLanguageIndex = languages[languageIndex].code.toLowerCase() === nativeLanguageCode
    ? languages.findIndex(language => language.code.toLowerCase() !== nativeLanguageCode)
    : languageIndex;
  const [level, setLevel] = useState<(typeof levels)[number]>('Intermediário (B1)');
  const [goal, setGoal] = useState<(typeof goals)[number]>(goals[0]);
  const [correctionStyle, setCorrectionStyle] = useState<(typeof correctionOptions)[number]>('Corrigir sempre');
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [transcriptEnabled, setTranscriptEnabled] = useState(true);
  const [calendarMemoryEnabled, setCalendarMemoryEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstConversation = useRef(createConversationStartController()).current;

  async function save() {
    if (!name.trim()) return setError(t('onboarding.nameRequired'));
    if (saving || profileTransition.blocking) return;
    setSaving(true);
    setError(null);
    try {
      const firstName = name.trim().split(/\s+/)[0];
      await runProfileTransition(async () => {
        const created = await apiRequest<{ ok: true; profile: { id: string }; user: { fields: { native_language_code?: NativeLanguageCode; language_settings_version?: number } } }>('/api/onboarding', {
          method: 'POST',
          body: JSON.stringify(buildOnboardingPayload({
            ...(capabilities?.learningContractVersion === 2 && nativeLanguageCode !== normalizeNativeLanguage(account?.nativeLanguageCode) ? { nativeLanguageCode, expectedLanguageSettingsVersion: account?.languageSettingsVersion ?? 1 } : {}),
            name,
            language: languages[selectedLanguageIndex],
            level,
            goal,
            correctionStyle,
            audioEnabled,
            transcriptEnabled,
            calendarMemoryEnabled,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })),
        });
        return { expectedProfileId: created.profile.id, expectedLanguageContext: { nativeLanguageCode: normalizeNativeLanguage(created.user.fields.native_language_code), languageSettingsVersion: created.user.fields.language_settings_version ?? 1 } };
      }, {
        beforePublish: () => router.replace({ pathname: '/onboarding', params: { completed: '1', firstName } }),
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t('profile.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  if (profileTransition.blocking) {
    const busy = profileTransition.phase === 'mutating' || profileTransition.phase === 'publishing-scope';
    return <SafeAreaView style={styles.recovery}><EmptyState centered description={profileTransition.error?.message ?? t('profile.savedPending')} talkitoIcon="languages" title={t('profile.confirming')}><ActionButton busy={busy} busyLabel={t('profile.confirmingBusy')} disabled={busy} label={t('profile.confirmAgain')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  }

  if (bootstrapError && completed !== '1') {
    return <SafeAreaView style={styles.recovery}><EmptyState centered description={bootstrapError.message} talkitoIcon="alert-badge" title={t('profile.unavailable')}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></EmptyState></SafeAreaView>;
  }

  async function startFirstConversation() {
    await firstConversation.start(async () => {
      setStartingChat(true);
      try {
        const result = await apiRequest<{ ok: true; conversation: { id: string } }>('/api/conversations/start', {
          method: 'POST',
          body: JSON.stringify({ vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1', mode: 'free_conversation', title: t('ma.chatStart.freeTitle'), interactionMode: 'conversation', targetUserMessageCount: 0 }),
        });
        router.replace({ pathname: '/chat', params: { conversationId: result.conversation.id } });
      } catch {
        router.replace('/home');
      } finally {
        setStartingChat(false);
      }
    });
  }

  if (completed === '1') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.celebration}>
          <TalkitoIcon name="party-popper" size={96} />
          <Text style={styles.title}>{t('onboarding.saved', { name: completedFirstName ?? '' })}</Text>
          <Text style={styles.subtitle}>{t('onboarding.firstConversationDescription')}</Text>
          <ActionButton busy={startingChat} busyLabel={t('onboarding.preparingConversation')} fullWidth icon={<TalkitoIcon name="microphone" size={28} />} label={t('onboarding.firstConversation')} onPress={() => void startFirstConversation()} />
          <ActionButton disabled={startingChat} fullWidth label={t('onboarding.explore')} onPress={() => router.replace('/home')} variant="outline" />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
      <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.keyboard}>
      <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        <View style={styles.topRow}><Text style={styles.pill}>{t('onboarding.step', { step: String(step) })}</Text><View style={[styles.pill, styles.aiPill, styles.aiPillRow]}><TalkitoIcon name="sparkles" size={26} /><Text style={styles.aiPillText}>{t('onboarding.adaptiveAi')}</Text></View></View>
        <View accessibilityRole="progressbar" style={styles.progressTrack}><View style={[styles.progressFill, { width: `${(step / 3) * 100}%` }]} /></View>
        <View style={styles.intro}><Text style={styles.title}>{t('onboarding.title')}</Text><Text style={styles.subtitle}>{t('onboarding.subtitle')}</Text></View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Mascot size={44} /><Text style={styles.subtitle}>{step === 1 ? t('onboarding.startingPoint') : step === 2 ? t('onboarding.goalPrompt') : t('onboarding.preferencesPrompt')}</Text></View>
        {step === 1 ? <>
          <Section title={t('onboarding.nativeLanguage')}><View style={styles.levels}>{nativeLanguages.map(option => <Pressable key={option.code} accessibilityState={{ selected: option.code === nativeLanguageCode, disabled: !nativeChoices.includes(option.code) }} disabled={!nativeChoices.includes(option.code)} onPress={() => { setNativeDraft(option.code); if (languages[selectedLanguageIndex].code.toLowerCase() === option.code) setLanguageIndex(languages.findIndex(language => language.code.toLowerCase() !== option.code)); }} style={[styles.level, option.code === nativeLanguageCode && styles.levelActive]}><Text style={[styles.levelText, option.code === nativeLanguageCode && styles.activeText]}>{option.name}</Text></Pressable>)}</View></Section>
          <Section title={t('onboarding.namePrompt')}><TextInput accessibilityLabel={t('onboarding.name')} autoComplete="name" maxLength={80} onChangeText={setName} placeholder={t('onboarding.name')} placeholderTextColor={colors.subtle} style={styles.input} value={name} /></Section>
          <Section title={t('onboarding.targetLanguage')}><View style={styles.choiceList}>{languages.map((language, index) => language.code.toLowerCase() === nativeLanguageCode ? null : <Choice key={language.code} active={index === selectedLanguageIndex} languageCode={language.code} meta={t(`language.meta.${language.code.toLowerCase()}` as 'language.meta.en')} onPress={() => setLanguageIndex(index)} title={t(`language.${language.code.toLowerCase()}` as 'language.en')} />)}</View></Section>
          <Section title={t('onboarding.levelPrompt')}><View style={styles.levels}>{levels.map((option, index) => <Pressable key={option} onPress={() => setLevel(option)} style={[styles.level, level === option && styles.levelActive]}><Text style={[styles.levelText, level === option && styles.activeText]}>{t((['choice.level.beginner','choice.level.intermediate','choice.level.advanced'] as const)[index])}</Text></Pressable>)}</View></Section>
        </> : null}

        {step === 2 ? <>
          <Section title={t('onboarding.focus')}><View style={styles.choiceList}>{goals.map((option, index) => <Choice key={option} active={goal === option} onPress={() => setGoal(option)} title={t((['choice.goal.natural','choice.goal.work','choice.goal.travel','choice.goal.vocabulary'] as const)[index])} />)}</View></Section>
          <CollapsibleSection title={t('onboarding.corrections')}><View style={styles.choiceList}>{correctionOptions.map((option, index) => <Choice key={option} active={correctionStyle === option} onPress={() => setCorrectionStyle(option)} title={t((['choice.correction.always','choice.correction.end','choice.correction.request'] as const)[index])} />)}</View></CollapsibleSection>
        </> : null}

        {step === 3 ? <Section title={t('onboarding.preferences')}><View style={styles.settings}>
          <Setting description={t('preferences.audioDescription')} label={t('preferences.audio')} onChange={setAudioEnabled} value={audioEnabled} />
          <Setting description={t('preferences.transcriptDescription')} label={t('preferences.transcript')} onChange={setTranscriptEnabled} value={transcriptEnabled} />
          <Setting description={t('preferences.memoryDescription')} label={t('preferences.memory')} onChange={setCalendarMemoryEnabled} value={calendarMemoryEnabled} />
        </View></Section> : null}

        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        <View style={styles.actions}>
          {step > 1 ? <ActionButton disabled={saving} label={t('common.back')} onPress={() => setStep((step - 1) as 1 | 2)} style={styles.flex1} variant="outline" /> : null}
          <ActionButton busy={saving} busyLabel={t('onboarding.saving')} disabled={saving || (step === 1 && !name.trim())} label={step < 3 ? t('common.continue') : t('onboarding.saveContinue')} onPress={() => step < 3 ? setStep((step + 1) as 2 | 3) : void save()} style={styles.flex1} />
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) { return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text>{children}</View>; }
function Choice({ active, title, meta, languageCode, onPress }: { active: boolean; title: string; meta?: string; languageCode?: string; onPress: () => void }) { return <Pressable accessibilityState={{ selected: active }} onPress={onPress} style={[styles.choice, active && styles.choiceActive]}>{languageCode ? <LanguageFlag code={languageCode} /> : null}<View style={styles.choiceCopy}><Text style={styles.choiceTitle}>{title}</Text>{meta ? <Text style={styles.choiceMeta}>{meta}</Text> : null}</View>{active ? <TalkitoIcon name="check-stamp" size={30} /> : null}</Pressable>; }
function Setting({ label, description, value, onChange }: { label: string; description: string; value: boolean; onChange: (value: boolean) => void }) { return <View style={styles.setting}><View style={styles.choiceCopy}><Text style={styles.choiceTitle}>{label}</Text><Text style={styles.choiceMeta}>{description}</Text></View><Switch onValueChange={onChange} thumbColor="#FFFFFF" trackColor={{ false: colors.track, true: colors.brand }} value={value} /></View>; }

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, recovery: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background }, keyboard: { flex: 1 }, content: { padding: 24, paddingBottom: 40, gap: 24, width: '100%', maxWidth: 520, alignSelf: 'center' }, topRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 }, pill: { paddingHorizontal: 12, paddingVertical: 7, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: '#F5F1E9', color: colors.muted, fontWeight: '800' }, aiPill: { backgroundColor: colors.brandSoft }, aiPillRow: { flexDirection: 'row', alignItems: 'center', gap: 5 }, aiPillText: { color: colors.brandText, fontWeight: '800' }, progressTrack: { height: 10, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.line }, progressFill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.brand }, intro: { gap: 5 }, title: { color: colors.text, fontSize: 29, lineHeight: 35, fontWeight: '900' }, subtitle: { color: colors.muted, fontSize: 17, lineHeight: 24 }, section: { gap: 12 }, sectionTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, input: { minHeight: 56, paddingHorizontal: 18, borderWidth: 2, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface, color: colors.text, fontSize: 16, fontWeight: '700' }, choiceList: { gap: 10 }, choice: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 2, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface }, choiceActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft }, flag: { minWidth: 42, paddingHorizontal: 8, paddingVertical: 7, overflow: 'hidden', textAlign: 'center', borderRadius: radii.small, backgroundColor: '#F5F1E9', color: colors.text, fontWeight: '900' }, choiceCopy: { flex: 1, gap: 3 }, choiceTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, choiceMeta: { color: colors.muted, lineHeight: 19 }, levels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, level: { paddingHorizontal: 13, paddingVertical: 10, borderWidth: 2, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface }, levelActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft }, levelText: { color: colors.muted, fontWeight: '800' }, activeText: { color: colors.brandText }, settings: { overflow: 'hidden', borderWidth: 2, borderColor: colors.line, borderRadius: radii.large, backgroundColor: colors.surface }, setting: { minHeight: 84, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: colors.line }, actions: { flexDirection: 'row', gap: 10 }, flex1: { flex: 1 }, error: { padding: 13, borderRadius: radii.small, backgroundColor: colors.dangerSoft, color: colors.danger, fontWeight: '700' }, celebration: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', alignItems: 'center', gap: 18, padding: 28 },
});
