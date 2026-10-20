import { useUiLanguage } from '@/i18n/LanguageProvider';
import { isTargetLanguageCode } from '@talkito/contracts';
import { useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Circle, Svg } from 'react-native-svg';
import { AppText as Text } from '@/components/AppText';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningSession } from '@/auth/learning-session';
import { signOutLearningSession } from '@/auth/session-cleanup';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { VocabularyCelebration } from './VocabularyCelebration';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { LanguageFlag } from '@/components/LanguageFlag';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { Mascot, mascotArtwork } from '@/components/Mascot';
import { useManualRefresh } from '@/components/useManualRefresh';
import { useCleanupNotice } from '@/features/chat/useCleanupNotice';
import { type TopicSuggestion } from '@/features/home/contract';
import { createMilestoneAckClient, milestoneAckIdentityKey } from '@/features/gamification/milestone-ack-client';
import { StreakMilestoneModal } from '@/features/gamification/StreakMilestoneModal';
import { homeNavigationRoutes } from '@/navigation/contract';
import { syncDailyReminderForPractice } from '@/notifications/reminder';
import { colors, radii } from '@/theme/tokens';

type HomePayload = {
  ok: true;
  gate: 'ready' | 'onboarding' | 'connections';
  home?: {
    user: { name: string };
    profile: { id: string; languageCode: string; languageName: string; level: string } | null;
    practice: { streak: number; practicedToday: boolean; milestoneDay: string; milestoneToCelebrate?: number | null };
    today: { goalMinutes: number; minutesToday: number; percent: number; weekConversations: number; weekConversationGoal: number; trail: { newWordsDone: boolean; conversationDone: boolean; reviewDone: boolean } };
    quests: { key: string; title: string; target: number; progress: number; complete: boolean }[];
    suggestions: TopicSuggestion[];
    feedback: { hasFeedback: boolean; correctionScore: number; recurringErrors: number; newWords: number };
    words: { vocabularyCount?: number; totalUsed: number; unusedPracticeWords: number; weeklyNew: number; mostRecent: { displayText: string; totalUses: number } | null };
  };
};

export function HomeScreen() {
  const { t, locale } = useUiLanguage();
  const { error: bootstrapError, isResolving, profileTransition, retryProfileResolution, scope } = useLearningSession();
  const routeParams = useLocalSearchParams<{ cleanupNotice?: string }>();
  const cleanupNotice = useCleanupNotice(routeParams.cleanupNotice);
  const [dismissedMilestoneKey, setDismissedMilestoneKey] = useState<string | null>(null);
  const [acknowledgingMilestone, setAcknowledgingMilestone] = useState(false);
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  const milestoneAck = useRef(createMilestoneAckClient()).current;
  const query = useQuery({
    ...learningQueryOptions(scope, learningKeys.home, ({ signal }) => apiRequest<HomePayload>('/api/mobile/home', { signal })),
  });
  const manualRefresh = useManualRefresh(query.refetch);

  useEffect(() => {
    if (query.data?.gate === 'onboarding') router.replace('/onboarding');
  }, [query.data?.gate]);

  useEffect(() => {
    const practicedToday = query.data?.home?.practice.practicedToday;
    if (typeof practicedToday === 'boolean') void syncDailyReminderForPractice(practicedToday);
  }, [query.data?.home?.practice.practicedToday]);

  async function acknowledgeMilestone() {
    const milestone = query.data?.home?.practice.milestoneToCelebrate ?? null;
    const profileId = query.data?.home?.profile?.id;
    const day = query.data?.home?.practice.milestoneDay;
    if (!milestone || !scope || !profileId || !day) return;
    const identity = { userId: scope.userId, profileId, day, milestone };
    const task = milestoneAck.tryAcknowledge(identity, () => apiRequest('/api/streak/ack-milestone', { method: 'POST', body: JSON.stringify({ milestone }) }));
    if (!task) return;
    setAcknowledgingMilestone(true); setMilestoneError(null);
    const acknowledged = await task;
    if (acknowledged) {
      setDismissedMilestoneKey(milestoneAckIdentityKey(identity));
      await query.refetch();
    } else setMilestoneError(milestoneAck.getSnapshot().error);
    setAcknowledgingMilestone(false);
  }

  async function signOut() {
    await signOutLearningSession();
  }

  if (profileTransition.blocking) {
    const busy = profileTransition.phase === 'mutating' || profileTransition.phase === 'publishing-scope';
    return <Centered label={profileTransition.error?.message ?? t("home.committedRecovery")}><ActionButton busy={busy} busyLabel={t("home.confirming")} disabled={busy} label={t("home.retryConfirm")} onPress={() => void retryProfileResolution()} /></Centered>;
  }
  if (!scope && bootstrapError) return <Centered label={bootstrapError.message}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></Centered>;
  if (!scope && isResolving) return <LoadingState note={t("home.organizing")} section="brand" title={t("home.preparing")} />;
  if (!scope) return <Centered label={t("home.noProfile")}><ActionButton label={t('common.retry')} onPress={() => void retryProfileResolution()} /></Centered>;
  if (query.isLoading) return <LoadingState note={t("home.organizing")} section="brand" title={t("home.preparing")} />;
  if (query.error && !query.data) {
    return (
      <Centered label={query.error.message}>
        <ActionButton label={t('common.retry')} onPress={() => void query.refetch()} />
      </Centered>
    );
  }
  if (query.data?.gate === 'onboarding') {
    return <Centered label={t("home.prepareProfile")}><ActionButton label={t("home.configureProfile")} onPress={() => router.replace('/onboarding')} /></Centered>;
  }
  if (query.data?.gate === 'connections') {
    return <Centered label={t("home.serviceUnavailable")}><ActionButton label={t('common.retry')} onPress={() => void query.refetch()} /><ActionButton label={t("home.signOut")} onPress={() => void signOut()} variant="outline" /></Centered>;
  }
  const home = query.data?.home;
  if (!home) return <Centered label={t("home.loadFailed")}><ActionButton label={t('common.retry')} onPress={() => void query.refetch()} /></Centered>;

  const languageCode = isTargetLanguageCode(home.profile?.languageCode) ? home.profile.languageCode : 'en';
  const languageName = t(`language.${languageCode}`);
  const milestoneIdentityKey = scope && home.profile && home.practice.milestoneToCelebrate
    ? milestoneAckIdentityKey({ userId: scope.userId, profileId: home.profile.id, day: home.practice.milestoneDay, milestone: home.practice.milestoneToCelebrate })
    : null;
  const milestone = milestoneIdentityKey === dismissedMilestoneKey ? null : (home.practice.milestoneToCelebrate ?? null);
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.brand} />}>
        <ScreenHeader
          streak={home.practice.streak}
          subtitle={t("home.ready")}
          title={<View style={styles.greeting}><Text accessibilityRole="header" style={styles.title}>{home.user.name ? t('home.greeting', { name: home.user.name }) : t('home.hello')}</Text><Mascot size={44} /></View>}
        />
        {cleanupNotice ? <Text accessibilityLiveRegion="polite" style={styles.error}>{cleanupNotice === 'A conversa foi encerrada, mas parte da limpeza local não foi concluída.' ? t('ma.chat.cleanupError') : cleanupNotice}</Text> : null}

        <Pressable accessibilityLabel={t('home.changeTarget', { language: languageName })} accessibilityRole="button" onPress={() => router.push({ pathname: '/onboarding', params: { mode: 'language' } })} style={styles.selector}>
          <LanguageFlag code={languageCode} size={36} /><Text style={styles.selectorText}>{languageName}</Text>
          <TalkitoIcon color={colors.muted} name="chevron-down" size={18} />
          <View style={styles.selectorDivider} /><TalkitoIcon name="growth-stairs" size={30} /><Text style={styles.selectorText}>{t('home.level', { level: home.profile?.level ? (home.profile.level.startsWith('Iniciante') ? t('choice.level.beginner') : home.profile.level.startsWith('Intermediário') ? t('choice.level.intermediate') : home.profile.level.startsWith('Avançado') ? t('choice.level.advanced') : home.profile.level) : 'B1' })}</Text>
        </Pressable>

        <View style={styles.todayCard}>
          <Text style={styles.sectionTitle}>{t("home.today")}</Text>
          <View style={styles.heroRow}>
            <GoalRing percent={Math.min(100, home.today.percent)} />
            <View style={styles.flex}>
              <Text style={styles.heroMinutes}>{t('home.minutes', { done: new Intl.NumberFormat(locale).format(home.today.minutesToday), goal: new Intl.NumberFormat(locale).format(home.today.goalMinutes) })}</Text>
              <Text style={styles.muted}>{t('home.weekConversations', { done: new Intl.NumberFormat(locale).format(home.today.weekConversations), goal: new Intl.NumberFormat(locale).format(home.today.weekConversationGoal) })}</Text>
            </View>
          </View>
          <StreakStrip streak={home.practice.streak} />
          <ActionButton fullWidth label={t("home.letsTalk")} onPress={() => router.push('/chat')} />
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}><Text style={styles.sectionTitle}>{t("home.trail")}</Text><Text style={styles.trailCount}>{[home.today.trail.newWordsDone, home.today.trail.conversationDone, home.today.trail.reviewDone].filter(Boolean).length}/3</Text></View>
          <TrailStep done={home.today.trail.newWordsDone} isLast={false} label={t("home.newWords")} meta={t("home.discover")} onPress={() => router.push(homeNavigationRoutes.newWords)} />
          <TrailStep done={home.today.trail.conversationDone} isLast={false} label={t("home.talkAI")} meta={t("home.chooseTopic")} onPress={() => router.push('/chat')} />
          <TrailStep done={home.today.trail.reviewDone} isLast label={t("home.review")} meta={t("home.remember")} onPress={() => router.push(homeNavigationRoutes.review)} />
        </View>


        <Pressable accessibilityRole="button" onPress={() => router.push(homeNavigationRoutes.calendar)} style={styles.calendarShortcut}><TalkitoIcon name="calendar-desk" size={48} /><View style={styles.flex}><Text style={styles.rowText}>{t("home.planConversation")}</Text><Text style={styles.muted}>{t("home.calendarTopics")}</Text></View><TalkitoIcon name="chevron-right" size={20} /></Pressable>

        <View style={styles.section}><SectionHeading action={t("home.viewAll")} onPress={() => router.push(homeNavigationRoutes.feedback)} title={t("home.recentFeedback")} /><View style={styles.metrics}><Metric value={home.feedback.hasFeedback ? `${home.feedback.correctionScore}/10` : '—'} label={t("home.corrections")} /><Metric value={String(home.feedback.recurringErrors)} label={t("home.recurringErrors")} /><Metric value={home.feedback.hasFeedback ? `+${home.feedback.newWords}` : '—'} label={t("home.newWordsMetric")} /></View></View>

        <VocabularyCelebration count={home.words.vocabularyCount ?? home.words.totalUsed} isVocabularyCount={home.words.vocabularyCount !== undefined} weeklyNew={home.words.weeklyNew} onPress={() => router.push(homeNavigationRoutes.words)} />
      </ScrollView>
      <AppBottomNav active="home" />
      <StreakMilestoneModal busy={acknowledgingMilestone} error={milestoneError} onAcknowledge={() => void acknowledgeMilestone()} streak={milestone} />

    </SafeAreaView>
  );
}

function Metric({ value, label }: { value: string; label: string }) { return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.muted}>{label}</Text></View>; }
function TrailStep({ label, meta, done, isLast, onPress }: { label: string; meta: string; done: boolean; isLast: boolean; onPress: () => void }) {
  const { t } = useUiLanguage();
  return (
    <View style={styles.trailRow}>
      <View style={styles.stepper}>
        <View style={[styles.stepNode, done && styles.stepNodeDone]}>{done ? <TalkitoIcon color="#FFFFFF" name="check" size={16} /> : null}</View>
        {!isLast ? <View style={[styles.stepLine, done && styles.stepLineDone]} /> : null}
      </View>
      <Pressable accessibilityLabel={t(done ? 'home.completedStep' : 'home.pendingStep', { label })} accessibilityRole="button" onPress={onPress} style={styles.trailCopy}>
        <Text style={styles.rowText}>{label}</Text>
        <Text style={styles.muted}>{meta}</Text>
      </Pressable>
      <TalkitoIcon name="target" size={34} />
    </View>
  );
}

function GoalRing({ percent }: { percent: number }) {
  const { t } = useUiLanguage();
  const size = 72;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <View accessibilityLabel={t('home.goalAccessible', { percent: String(Math.round(percent)) })} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }} style={styles.ringWrap}>
      <Svg height={size} width={size}>
        <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={colors.track} strokeWidth={stroke} />
        <Circle cx={size / 2} cy={size / 2} fill="none" origin={`${size / 2}, ${size / 2}`} r={radius} rotation={-90} stroke={colors.brand} strokeDasharray={`${circumference} ${circumference}`} strokeDashoffset={circumference * (1 - percent / 100)} strokeLinecap="round" strokeWidth={stroke} />
      </Svg>
      <Text style={styles.ringLabel}>{Math.round(percent)}%</Text>
    </View>
  );
}

function StreakStrip({ streak }: { streak: number }) {
  const { t } = useUiLanguage();
  const filled = Math.min(7, Math.max(0, streak));
  return (
    <View accessibilityLabel={t('practice.streakLabel', { count: streak })} accessibilityRole="text" style={styles.streakStrip}>
      {[0, 1, 2, 3, 4, 5, 6].map((index) => {
        if (index === 6 && streak > 0) return <TalkitoIcon key={index} name="streak-flame" size={30} />;
        const isFilled = index >= 7 - filled;
        return <View key={index} style={[styles.streakDot, isFilled && styles.streakDotFilled]} />;
      })}
      <Text style={styles.streakStripText}>{t('practice.days', { count: streak })}</Text>
    </View>
  );
}
function SectionHeading({ title, action, onPress }: { title: string; action: string; onPress: () => void }) { return <View style={styles.rowBetween}><Text style={styles.sectionTitle}>{title}</Text><Pressable accessibilityRole="button" onPress={onPress} style={styles.sectionAction}><Text style={styles.startLink}>{action}</Text><TalkitoIcon color={colors.info} name="chevron-right" size={16} /></Pressable></View>; }
function Centered({ label, children }: { label: string; children?: React.ReactNode }) { const { t } = useUiLanguage(); return <SafeAreaView style={styles.center}><EmptyState centered description={label} mascotSource={mascotArtwork} title={t("home.continueFailed")}>{children}</EmptyState></SafeAreaView>; }

const styles = StyleSheet.create({
  calendarShortcut: { padding: 18, minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large },
  safe: { flex: 1, backgroundColor: colors.background }, center: { flex: 1, padding: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 52, gap: 22 }, greeting: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }, title: { flexShrink: 1, color: colors.text, fontSize: 28, fontWeight: '900' }, selector: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium }, flag: { paddingHorizontal: 9, paddingVertical: 5, overflow: 'hidden', borderRadius: 8, backgroundColor: colors.brandSoft, color: colors.brandText, fontWeight: '900' }, selectorText: { color: colors.text, fontWeight: '800', flexShrink: 1 }, selectorDivider: { width: 1, height: 24, backgroundColor: colors.line }, flex: { flex: 1 }, card: { gap: 13, padding: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large }, todayCard: { gap: 14, padding: 20, backgroundColor: colors.brandSoft, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large }, section: { gap: 12 }, sectionTitle: { flexShrink: 1, color: colors.text, fontSize: 20, fontWeight: '900' }, sectionAction: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 2 }, rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, questPill: { alignSelf: 'flex-start', marginTop: 2, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.brandSoft }, questPillText: { color: colors.brandText, fontSize: 12, fontWeight: '800' }, muted: { color: colors.muted, lineHeight: 20 }, heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 }, trailCount: { paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden', borderRadius: radii.pill, color: colors.brandText, backgroundColor: colors.brandSoft, fontWeight: '900' }, ringWrap: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' }, ringLabel: { position: 'absolute', color: colors.brandText, fontSize: 16, fontWeight: '900' }, heroMinutes: { color: colors.brandText, fontSize: 24, fontWeight: '900' }, streakStrip: { flexDirection: 'row', alignItems: 'center', gap: 6 }, streakDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.line }, streakDotFilled: { backgroundColor: colors.sun }, streakStripText: { marginLeft: 4, color: colors.sunText, fontSize: 12, fontWeight: '800' }, stepper: { width: 28, alignSelf: 'stretch', alignItems: 'center' }, stepNode: { zIndex: 1, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.lineDeep }, stepNodeDone: { backgroundColor: colors.brand, borderColor: colors.brand }, stepLine: { position: 'absolute', top: 28, bottom: -13, width: 2, backgroundColor: colors.line }, stepLineDone: { backgroundColor: colors.brand }, trailRow: { flexDirection: 'row', gap: 12 }, trailCopy: { minWidth: 0, flex: 1, gap: 2, minHeight: 52, justifyContent: 'center' }, questRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, completedQuest: { backgroundColor: colors.brandSoft, borderColor: colors.line }, questIcon: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 19, backgroundColor: colors.brandSoft }, rowText: { color: colors.text, fontSize: 16, fontWeight: '800' }, topicCard: { gap: 12, padding: 16, backgroundColor: colors.surface, borderRadius: radii.large, borderWidth: 1, borderColor: colors.line }, topicInputRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderWidth: 2, borderColor: colors.lineDeep, borderRadius: radii.medium }, topicInput: { minWidth: 0, flex: 1, color: colors.text, fontSize: 16 }, topicActions: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, topicAction: { flex: 1 }, error: { padding: 12, borderRadius: radii.small, backgroundColor: colors.dangerSoft, color: colors.danger, fontWeight: '700' }, listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 15, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, suggestionIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: colors.infoSoft }, listCopy: { flex: 1, gap: 3 }, startLink: { color: colors.brandText, fontWeight: '900' }, metrics: { flexDirection: 'row', gap: 8 }, metric: { flex: 1, minHeight: 108, padding: 12, justifyContent: 'space-between', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium }, metricValue: { color: colors.text, fontSize: 24, fontWeight: '900' }, bigNumber: { color: colors.brandText, fontSize: 44, fontWeight: '900' }, recentChip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.wordsSoft }, recentChipText: { color: colors.wordsText, fontSize: 15, fontWeight: '800' }, logout: { alignItems: 'center', padding: 14 }, logoutText: { color: colors.danger, fontWeight: '800' },
});
