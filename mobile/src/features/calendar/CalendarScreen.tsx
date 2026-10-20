import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useManualRefresh } from '@/components/useManualRefresh';
import { colors, radii, calendarHeat } from '@/theme/tokens';
import { createPracticeNavigationController, type PracticeNavigationState } from '@/features/practice-navigation-controller';
import { calendarDayRouteParams, formatPracticeDuration } from './contract';

type Day = { date: string; day: number; hasFeedback: boolean; flashcardWords: number; intensity: number; hasPractice?: boolean };
type CalendarData = {
  month: string; monthLabel: string; previousMonth: string; nextMonth: string; firstWeekday: number; days: Day[];
  feedbackCount: number; conversationCount: number; totalPracticeSeconds: number; weekPracticeSeconds: number; streak: number;
  today?: string; timeZone?: string; latestFeedback?: { fields: { date?: string } } | null;
  suggestedTopics: { title: string; reason: string }[];
};

export function CalendarScreen() {
  const { t, locale } = useUiLanguage();
  const scope = useLearningScope();
  const params = useLocalSearchParams<{ month?: string }>();
  const requestedMonth = first(params.month);
  const [listMode, setListMode] = useState(false);
  const [month, setMonth] = useState<string | undefined>(requestedMonth);
  const [practiceState, setPracticeState] = useState<PracticeNavigationState>({ busyKey: null, error: null });
  const [practiceController] = useState(() => createPracticeNavigationController(setPracticeState));
  const query = useQuery({ ...learningQueryOptions(scope, (activeScope) => learningKeys.calendar(activeScope, month ?? 'current'), ({ signal }) => apiRequest<{ ok: true; calendar: CalendarData }>(`/api/calendar${month ? `?month=${month}` : ''}`, { signal })) });
  const manualRefresh = useManualRefresh(query.refetch);
  const calendar = query.data?.calendar;

  useFocusEffect(useCallback(() => {
    practiceController.focus();
    return () => practiceController.blur();
  }, [practiceController]));

  async function start(endpoint: string, key: string, body?: Record<string, string>) {
    await practiceController.run(key,
      () => apiRequest<{ ok: true; conversation: { id: string } }>(endpoint, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
      (data) => router.push({ pathname: '/chat', params: { conversationId: data.conversation.id } }),
    );
  }

  const latestDate = dateKey(calendar?.latestFeedback?.fields.date);
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.calendar} />}>
        <ScreenHeader subtitle={t('ma.calendar.subtitle')} title={t('ma.calendar.title')} />
        {!scope || query.isLoading ? <LoadingState section="calendar" title={t('ma.calendar.loading')} variant="inline" /> : null}
        {calendar ? <>
          <View style={styles.card}>
            <View style={styles.monthNav}><Pressable accessibilityLabel={t('ma.calendar.previous')} onPress={() => setMonth(calendar.previousMonth)} style={styles.arrow}><TalkitoIcon color={colors.calendarText} name="chevron-left" size={20} /></Pressable><View style={styles.flex}><Text style={styles.monthTitle}>{capitalize(calendar.monthLabel)}</Text><Text style={styles.meta}>{t('ma.calendar.feedbackCount', { count: calendar.feedbackCount })} · {t('ma.calendar.conversationCount', { count: calendar.conversationCount })}{calendar.streak ? ` · ${t('ma.calendar.streak', { count: calendar.streak })}` : ''}</Text></View><Pressable accessibilityLabel={t('ma.calendar.next')} onPress={() => setMonth(calendar.nextMonth)} style={styles.arrow}><TalkitoIcon color={colors.calendarText} name="chevron-right" size={20} /></Pressable></View>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: listMode }} onPress={() => setListMode((value) => !value)} style={styles.listToggle}><Text style={styles.listToggleText}>{listMode ? t('ma.calendar.viewCalendar') : t('ma.calendar.viewList')}</Text></Pressable>
            {listMode ? <View style={styles.dayList}>{calendar.days.map((day) => <Pressable key={day.date} accessibilityRole="button" onPress={() => router.push({ pathname: '/calendar-day', params: calendarDayRouteParams(day.date, calendar.month) })} style={styles.dayListRow}><Text style={styles.dayText}>{day.day} · {calendar.monthLabel}</Text><Text style={styles.meta}>{[day.hasFeedback && t('ma.calendar.withFeedback'), day.flashcardWords > 0 && t('ma.calendar.reviewedWords', { count: day.flashcardWords }), (day.hasPractice || day.intensity > 0) && t('ma.calendar.withPractice')].filter(Boolean).join(' · ') || t('ma.calendar.noPractice')}</Text></Pressable>)}</View> : <>            <View style={styles.grid}>{weekdayLabels(locale).map((label, index) => <Text key={`${label}-${index}`} style={styles.weekday}>{label}</Text>)}{Array.from({ length: calendar.firstWeekday }, (_, index) => <View key={`empty-${index}`} style={styles.day} />)}{calendar.days.map((day) => { const today = day.date === calendar.today; return <Pressable accessibilityLabel={[day.date, today && t('ma.calendar.today'), (day.hasPractice || day.intensity > 0) && t('ma.calendar.withPractice'), day.hasFeedback && t('ma.calendar.withFeedback'), day.flashcardWords && t('ma.calendar.reviewedWords', { count: day.flashcardWords })].filter(Boolean).join(', ')} key={day.date} onPress={() => router.push({ pathname: '/calendar-day', params: calendarDayRouteParams(day.date, calendar.month) })} style={[styles.day, day.intensity > 0 && styles[`heat${day.intensity}` as keyof typeof styles] as object, today && styles.today]}><Text style={styles.dayText}>{day.day}</Text>{day.hasFeedback || day.flashcardWords || day.hasPractice || day.intensity > 0 ? <View style={styles.dot} /> : null}</Pressable>; })}</View></>}

            <View style={styles.legend}><Text style={styles.legendText}>{t('ma.calendar.less')}</Text>{[1,2,3,4].map((level) => <View key={level} style={[styles.legendSwatch, styles[`heat${level}` as keyof typeof styles] as object]} />)}<Text style={styles.legendText}>{t('ma.calendar.more')}</Text></View>
          </View>
          <View style={styles.timeCard}><View style={styles.rowBetween}><View style={styles.flex}><Text style={styles.eyebrow}>{t('ma.calendar.monthTime')}</Text><Text style={styles.duration}>{formatPracticeDuration(calendar.totalPracticeSeconds, locale)}</Text></View><TalkitoIcon name="clock-timer" size={72} /></View><Text style={styles.week}>{t('ma.calendar.weekTime', { time: formatPracticeDuration(calendar.weekPracticeSeconds, locale) })}</Text><Text style={styles.metaLeft}>{t('ma.calendar.monthTimeDescription', { month: calendar.monthLabel })}</Text></View>
          <View style={styles.section}><Text style={styles.sectionTitle}>{t('ma.calendar.memory')}</Text>{latestDate ? <View style={styles.memoryCard}><Pressable onPress={() => router.push({ pathname: '/calendar-day', params: calendarDayRouteParams(latestDate, calendar.month) })} style={styles.memoryRow}><View style={styles.flex}><Text style={styles.suggestionTitle}>{t('ma.calendar.latest')}</Text><Text style={styles.metaLeft}>{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${latestDate}T12:00:00Z`))}</Text></View><TalkitoIcon color={colors.muted} name="chevron-right" size={18} /></Pressable><ActionButton busy={practiceState.busyKey === `date:${latestDate}`} busyLabel={t('common.loading')} fullWidth label={t('ma.calendar.practiceFocus')} onPress={() => void start(`/api/daily-feedback/${latestDate}/practice`, `date:${latestDate}`)} section="calendar" /></View> : <EmptyState description={t('ma.calendar.emptyDescription')} talkitoIcon="calendar-desk" title={t('ma.calendar.emptyTitle')} />}</View>
<ActionButton fullWidth label={t('ma.calendar.chooseTopic')} onPress={() => router.push('/chat')} section="calendar" variant="outline" />
          {practiceState.error ? <Text accessibilityRole="alert" style={styles.error}>{practiceState.error}</Text> : null}
        </> : null}
        {query.error ? <><Text accessibilityRole="alert" style={styles.error}>{query.error.message}</Text><ActionButton label={t('common.retry')} onPress={() => void query.refetch()} section="calendar" variant="outline" /></> : null}
      </ScrollView>
      <AppBottomNav active="calendar" />
    </SafeAreaView>
  );
}

function first(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
function dateKey(value?: string) { if (!value) return ''; const match = value.match(/^\d{4}-\d{2}-\d{2}/); return match?.[0] ?? ''; }
function capitalize(value: string) { return value ? value[0].toUpperCase() + value.slice(1) : value; }
function weekdayLabels(locale: string) { if (locale === 'pt-BR') return ['D','S','T','Q','Q','S','S']; const sunday = new Date('2024-01-07T12:00:00Z'); return Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(sunday.getTime() + index * 86400000)).slice(0, 2)); }

const styles = StyleSheet.create({
  listToggle: { minHeight: 48, justifyContent: 'center', alignItems: 'center' }, listToggleText: { color: colors.brandText, fontWeight: '600' }, dayList: { gap: 6 }, dayListRow: { minHeight: 56, justifyContent: 'center', gap: 4, padding: 12, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 32, gap: 20 }, card: { padding: 16, gap: 14, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, monthNav: { flexDirection: 'row', alignItems: 'center', gap: 10 }, flex: { minWidth: 0, flex: 1 }, arrow: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: colors.sunSoft }, monthTitle: { color: colors.text, fontSize: 18, fontWeight: '900', textAlign: 'center' }, meta: { color: colors.muted, fontSize: 12, lineHeight: 18, textAlign: 'center' }, metaLeft: { color: colors.muted, fontSize: 12, lineHeight: 18 }, grid: { flexDirection: 'row', flexWrap: 'wrap' }, weekday: { width: '14.285%', height: 30, color: colors.muted, fontSize: 12, fontWeight: '900', textAlign: 'center', textAlignVertical: 'center' }, day: { width: '14.285%', height: 45, alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: 11 }, dayText: { color: colors.text, fontWeight: '800' }, today: { borderWidth: 2, borderColor: colors.calendar }, dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.calendar }, heat1: { backgroundColor: calendarHeat[0] }, heat2: { backgroundColor: calendarHeat[1] }, heat3: { backgroundColor: calendarHeat[2] }, heat4: { backgroundColor: calendarHeat[3] }, legend: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }, legendText: { color: colors.muted, fontSize: 12 }, legendSwatch: { width: 12, height: 12, borderRadius: 3 }, timeCard: { gap: 8, padding: 20, borderRadius: radii.large, backgroundColor: colors.sunSoft, borderWidth: 2, borderColor: colors.sunLine }, rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, eyebrow: { color: colors.sunText, fontSize: 12, letterSpacing: 1, fontWeight: '900' }, duration: { color: colors.sunText, fontSize: 35, fontWeight: '900' }, week: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6, color: colors.sunText, backgroundColor: colors.surface, borderRadius: radii.pill, fontWeight: '800' }, section: { gap: 10 }, sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '900' }, memoryCard: { gap: 10, padding: 14, backgroundColor: colors.surface, borderRadius: radii.medium, borderWidth: 1, borderColor: colors.line }, memoryRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10 }, suggestion: { minHeight: 72, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, suggestionTitle: { color: colors.text, fontSize: 15, fontWeight: '900' }, empty: { padding: 17, color: colors.muted, textAlign: 'center', backgroundColor: colors.surface, borderRadius: radii.medium }, error: { padding: 12, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small },
});
