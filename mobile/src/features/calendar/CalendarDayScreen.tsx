import { MessageActions } from '@/features/chat/MessageActions';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { BackButton } from '@/components/BackButton';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useManualRefresh } from '@/components/useManualRefresh';
import { createPracticeNavigationController, type PracticeNavigationState } from '@/features/practice-navigation-controller';
import { colors, radii } from '@/theme/tokens';
import { calendarDayPresentation, calendarMonthForDate } from './contract';

type FeedbackLanguageHistory = { conversationId: string; nativeLanguageCode: 'pt-BR' | 'es' | 'en'; strengths: string; weaknesses: string; recommendedFocus: string; recurringErrors: string[]; suggestedTopics: { title: string; reason: string }[] };
type Detail = { ok: true; completedPracticeSessions: { id: string; type: 'flashcards' | 'new_words'; durationSeconds: number }[]; date: string; feedback: { fields: { correction_score: number; fluency_score: number; new_words_count: number; strengths: string; weaknesses: string; recommended_focus: string } } | null; completedConversations: { id: string; title: string; summary: string; durationSeconds: number; nativeLanguageCode?: 'pt-BR' | 'es' | 'en' }[]; feedbackLanguageHistory?: FeedbackLanguageHistory[]; recurringErrors: string[]; suggestedTopics: { title: string; reason: string }[] };

export function CalendarDayScreen() {
  const { t, locale, nativeLanguageCode } = useUiLanguage();
  const scope = useLearningScope();
  const params = useLocalSearchParams<{ date?: string; month?: string }>();
  const date = first(params.date);
  const month = first(params.month) ?? (date ? calendarMonthForDate(date) : undefined);
  const query = useQuery({ ...learningQueryOptions(scope && date ? scope : null, (activeScope) => learningKeys.calendarDay(activeScope, date!), ({ signal }) => apiRequest<Detail>(`/api/daily-feedback/${date}`, { signal })) });
  const manualRefresh = useManualRefresh(query.refetch);
  const [practiceState, setPracticeState] = useState<PracticeNavigationState>({ busyKey: null, error: null });
  const [practiceController] = useState(() => createPracticeNavigationController(setPracticeState));
  const data = query.data;
  const presentation = calendarDayPresentation({
    hasFeedback: Boolean(data?.feedback),
    conversationCount: data?.completedConversations.length ?? 0,
    suggestionCount: data?.suggestedTopics.length ?? 0,
    recurringErrorCount: data?.recurringErrors.length ?? 0,
  });

  useFocusEffect(useCallback(() => {
    practiceController.focus();
    return () => practiceController.blur();
  }, [practiceController]));

  async function start(endpoint: string, key: string, body?: Record<string, string>) {
    await practiceController.run(key,
      () => apiRequest<{ ok: true; conversation: { id: string } }>(endpoint, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
      (result) => router.push({ pathname: '/chat', params: { conversationId: result.conversation.id } }),
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.calendar} />}>
        <BackButton label={t('ma.calendar.dayBack')} onPress={() => router.replace({ pathname: '/calendar', params: month ? { month } : {} })} />
        <View style={styles.heading}><TalkitoIcon name="calendar-desk" size={76} /><View style={styles.flex}><Text style={styles.title}>{date ? formatDate(date, locale) : t('ma.calendar.practice')}</Text><Text style={styles.subtitle}>{t('ma.calendar.dayMemory')}</Text></View></View>
        {!scope || query.isLoading ? <LoadingState section="calendar" title={t('ma.calendar.dayLoading')} variant="inline" /> : null}
        {data?.feedback && presentation.feedback === 'populated' ? <>
          <View style={styles.metrics}><Metric label={t('ma.progress.corrections')} value={`${data.feedback.fields.correction_score}/10`} /><Metric label={t('ma.calendar.fluency')} value={`${data.feedback.fields.fluency_score}/10`} /><Metric label={t('ma.calendar.words')} value={`+${data.feedback.fields.new_words_count}`} /></View>
          <View style={styles.card}><Text style={styles.sectionTitle}>{t('ma.calendar.observed')}</Text><Text style={styles.copy}>{data.feedback.fields.strengths}</Text><Text style={styles.meta}>{data.feedback.fields.weaknesses}</Text><View style={styles.focus}><TalkitoIcon name="target" size={36} /><Text style={styles.focusText}>{data.feedback.fields.recommended_focus}</Text></View><View style={styles.tags}>{data.recurringErrors.map((item) => <Text key={item} style={styles.tag}>{item}</Text>)}{presentation.rhythm === 'good' ? <Text style={styles.goodTag}>{t('ma.calendar.goodPace')}</Text> : null}</View></View>
          <ActionButton busy={practiceState.busyKey === 'focus'} busyLabel={t('common.loading')} fullWidth label={t('ma.calendar.practiceFocus')} onPress={() => void start(`/api/daily-feedback/${date}/practice`, 'focus')} section="calendar" />
        </> : data ? <EmptyState description={t('ma.calendar.noFeedbackDescription')} talkitoIcon="calendar-desk" title={t('ma.calendar.noFeedback')} /> : null}
        {data?.feedbackLanguageHistory?.length ? <View style={styles.section}><Text style={styles.sectionTitle}>{t('ma.calendar.feedbackHistory')}</Text>{data.feedbackLanguageHistory.map((entry) => <View key={entry.conversationId} style={styles.card}><Text accessibilityRole="header" style={styles.historyTitle}>{t('ma.calendar.originalFeedbackLanguage', { language: t(`language.${entry.nativeLanguageCode}`) })}</Text>{data.completedConversations.find((conversation) => conversation.id === entry.conversationId)?.title ? <Text style={styles.meta}>{data.completedConversations.find((conversation) => conversation.id === entry.conversationId)?.title}</Text> : null}{entry.strengths ? <Text style={styles.copy}>{entry.strengths}</Text> : null}{entry.weaknesses ? <Text style={styles.meta}>{entry.weaknesses}</Text> : null}{entry.recommendedFocus ? <View style={styles.focus}><TalkitoIcon name="target" size={32} /><Text style={styles.focusText}>{entry.recommendedFocus}</Text></View> : null}{entry.recurringErrors.length ? <View style={styles.tags}>{entry.recurringErrors.map((item, index) => <Text key={`${item}-${index}`} style={styles.tag}>{item}</Text>)}</View> : null}{entry.suggestedTopics.length ? <View style={styles.historyTopics}><Text style={styles.historyTopicLabel}>{t('ma.calendar.originalTopics')}</Text>{entry.suggestedTopics.map((item, index) => <Text key={`${item.title}-${index}`} style={styles.meta}>{item.title} · {item.reason}</Text>)}</View> : null}{entry.nativeLanguageCode !== nativeLanguageCode ? <MessageActions copyEnabled={false} label={t('ma.calendar.feedbackHistory')} nativeLanguageCode={nativeLanguageCode} sourceLanguage={entry.nativeLanguageCode} text={[entry.strengths, entry.weaknesses, entry.recommendedFocus].filter(Boolean).join('\n')} /> : null}</View>)}</View> : null}
        {data?.completedPracticeSessions?.length ? <View style={styles.section}><Text style={styles.sectionTitle}>{t('ma.calendar.dayPractice')}</Text>{data.completedPracticeSessions.map((practice) => <View style={styles.conversation} key={practice.id}><TalkitoIcon name="book-open" size={44} /><View style={styles.flex}><Text style={styles.conversationTitle}>{t(practice.type === 'new_words' ? 'ma.calendar.newWordsPractice' : 'ma.calendar.flashcardsPractice')}</Text></View><Text style={styles.minutes}>{t('ma.calendar.minutes', { count: Math.round(practice.durationSeconds / 60) })}</Text></View>)}</View> : null}
        <View style={styles.section}><Text style={styles.sectionTitle}>{t('ma.calendar.dayConversations')}</Text>{data?.completedConversations.map((item) => <View key={item.id} style={styles.conversation}><TalkitoIcon name="listening-bubble" size={44} /><View style={styles.flex}><Text style={styles.conversationTitle}>{item.title}</Text><Text style={styles.meta}>{item.summary}</Text></View><View style={styles.durationPill}><TalkitoIcon name="clock-timer" size={20} /><Text style={styles.minutes}>{t('ma.calendar.minutes', { count: Math.max(1, Math.round(item.durationSeconds / 60)) })}</Text></View></View>)}{data && presentation.conversations === 'empty' ? <Text style={styles.empty}>{t('ma.calendar.noDayConversations')}</Text> : null}</View>
        {data && presentation.suggestions === 'populated' ? <View style={styles.section}><Text style={styles.sectionTitle}>{t('ma.calendar.continue')}</Text>{data.suggestedTopics.slice(0, 3).map((item, index) => <View key={`${item.title}-${index}`} style={styles.suggestion}><TalkitoIcon name={index === 0 ? 'target' : 'listening-bubble'} size={38} /><View style={styles.flex}><Text style={styles.conversationTitle}>{item.title}</Text><Text style={styles.meta}>{item.reason}</Text></View><ActionButton busy={practiceState.busyKey === `topic:${index}`} busyLabel={t('common.loading')} compact label={t('ma.calendar.practice')} onPress={() => void start('/api/conversations/start', `topic:${index}`, { vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1', title: item.title, reason: item.reason, source: 'calendar_based', mode: 'calendar_focus' })} section="calendar" variant="outline" /></View>)}</View> : null}
        {practiceState.error ? <Text accessibilityRole="alert" style={styles.error}>{practiceState.error}</Text> : null}
        {query.error ? <><Text accessibilityRole="alert" style={styles.error}>{query.error.message}</Text><ActionButton label={t('common.retry')} onPress={() => void query.refetch()} section="calendar" variant="outline" /></> : null}
      </ScrollView>
      <AppBottomNav active="calendar" />
    </SafeAreaView>
  );
}

function Metric({ value, label }: { value: string; label: string }) { return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.meta}>{label}</Text></View>; }
function first(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
function formatDate(value: string, locale: string) { return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`)); }

const styles = StyleSheet.create({
  historyTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, historyTopics: { gap: 5 }, historyTopicLabel: { color: colors.text, fontSize: 13, fontWeight: '800' },
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 32, gap: 19 }, heading: { flexDirection: 'row', alignItems: 'center', gap: 13 }, flex: { minWidth: 0, flex: 1 }, title: { color: colors.text, fontSize: 27, fontWeight: '900' }, subtitle: { color: colors.muted, fontSize: 16, marginTop: 3 }, metrics: { flexDirection: 'row', gap: 8 }, metric: { flex: 1, minHeight: 88, alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, metricValue: { color: colors.calendarText, fontSize: 23, fontWeight: '900' }, meta: { color: colors.muted, fontSize: 12, lineHeight: 18 }, card: { gap: 12, padding: 18, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, section: { gap: 10 }, sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '900' }, copy: { color: colors.text, fontSize: 15, lineHeight: 22 }, focus: { padding: 12, flexDirection: 'row', gap: 9, borderRadius: radii.medium, backgroundColor: colors.sunSoft }, focusText: { flex: 1, color: colors.warning, fontWeight: '800', lineHeight: 20 }, tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, tag: { paddingHorizontal: 9, paddingVertical: 5, color: colors.warning, backgroundColor: colors.sunSoft, borderRadius: radii.pill, fontSize: 12, fontWeight: '800' }, goodTag: { paddingHorizontal: 9, paddingVertical: 5, color: colors.brandText, backgroundColor: colors.brandSoft, borderRadius: radii.pill, fontSize: 12, fontWeight: '800' }, conversation: { minHeight: 74, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: radii.medium, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, conversationTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, durationPill: { flexDirection: 'row', alignItems: 'center', gap: 4 }, minutes: { color: colors.calendarText, fontWeight: '900' }, suggestion: { minHeight: 72, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, empty: { padding: 17, color: colors.muted, textAlign: 'center', backgroundColor: colors.surface, borderRadius: radii.medium }, error: { padding: 12, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small },
});
