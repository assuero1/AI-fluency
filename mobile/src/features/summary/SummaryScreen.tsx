import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest, type ApiRequestMetrics } from '@/api/client';
import { invalidateLearning } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { AppBottomNav } from '@/components/AppBottomNav';
import { SavedVocabularyCard } from './SavedVocabularyCard';
import { ActionButton } from '@/components/ActionButton';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { Mascot } from '@/components/Mascot';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useManualRefresh } from '@/components/useManualRefresh';
import { useCleanupNotice } from '@/features/chat/useCleanupNotice';
import { AchievementToast, type AchievementUnlock } from '@/features/gamification/AchievementToast';
import { achievementScopeKey, consumePendingAchievements, createScopedAchievementConsumer } from '@/features/gamification/achievements';
import { colors, radii } from '@/theme/tokens';
import { summaryHistoryVocabularyRows, summaryVocabularyPresentation, summaryVocabularyRequest, summaryCandidateKindLabel, conversationDurationMinutes, isSummaryCandidateSelectable, eligibleSummaryCandidateIds, formatSummarySaveResult, mergeSummarySavedWords, summaryCollectionPresentation, summaryLearnerName } from './contract';
import { SummaryPracticeActions } from './SummaryPracticeActions';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { type ConversationVocabularyInput, translateUi, type InterfaceLocale } from '@talkito/contracts';

function vocabularyTiming(stage: 'summary' | 'input' | 'candidates' | 'save') {
  if (process.env.EXPO_PUBLIC_QA_METRICS !== '1') return undefined;
  return ({ totalMs, headersMs, downloadMs, parseMs }: ApiRequestMetrics) => {
    console.info('[vocabulary-ui-timing]', { stage, totalMs, headersMs, downloadMs, parseMs });
  };
}


function timedVocabularyRequest(input: Parameters<typeof summaryVocabularyRequest>[0]) {
  const started = performance.now();
  const request = summaryVocabularyRequest(input);
  if (process.env.EXPO_PUBLIC_QA_METRICS === '1') console.info('[vocabulary-local-timing]', {
    durationMs: performance.now() - started, messages: input.messages.length, inventorySize: input.words.length,
    candidateCount: request.newCandidateIds.length, knownCount: request.knownCount, unknownCount: request.unknownCount,
    segmentation: request.segmentation,
  });
  return request;
}

type RecordOf<T> = { id: string; fields: T };
type SummaryPayload = { ok: true; conversation: RecordOf<{ duration_seconds: number }>; dailyFeedback: RecordOf<{ correction_score: number; new_words_count: number; strengths: string; recommended_focus: string }>; corrections: unknown[]; words: RecordOf<{ display_text: string; lemma: string; translation: string; total_uses: number }>[]; wordSensesUsage: { wordId: string; translation: string; isPrimary: boolean; totalUses: number }[]; unusedWordCount: number; topicTitle: string; user: RecordOf<{ Name?: string; name?: string }> };
type SavedWord = { wordId: string; displayText: string; translation: string; candidateIds: string[] };
type Candidate = { id: string; displayText: string; translation: string; candidateIds: string[]; occurrenceCount: number; correctOccurrenceCount: number; incorrectOccurrenceCount: number; eligible: boolean; kind: 'new_word' | 'new_sense_of_existing'; existingTranslation?: string };

export function SummaryScreen() {
  const scope = useLearningScope();
  const params = useLocalSearchParams<{ conversationId?: string }>();
  const conversationId = Array.isArray(params.conversationId) ? params.conversationId[0] : params.conversationId;
  return <SummaryContent key={JSON.stringify([scope?.userId, scope?.profileId, conversationId])} />;
}

function SummaryContent() {
  const { t, locale } = useUiLanguage();
  const scope = useLearningScope();
  const params = useLocalSearchParams<{ conversationId?: string; cleanupNotice?: string }>();
  const conversationId = Array.isArray(params.conversationId) ? params.conversationId[0] : params.conversationId;
  const cleanupNotice = useCleanupNotice(params.cleanupNotice);
  const queryClient = useQueryClient();
  const summary = useQuery({ ...learningQueryOptions(scope && conversationId ? scope : null, (activeScope) => learningKeys.summary(activeScope, conversationId!), ({ signal }) => apiRequest<SummaryPayload>(`/api/conversations/${encodeURIComponent(conversationId!)}/summary`, { signal, onMetrics: vocabularyTiming('summary') })) });
  const manualRefresh = useManualRefresh(summary.refetch);
  const retryUnresolvedRef = useRef(false);
  // TanStack executes queryFn asynchronously; it does not read the retry ref during render.
  // eslint-disable-next-line react-hooks/refs
  const candidates = useQuery({ ...learningQueryOptions(scope && conversationId ? scope : null, (activeScope) => [...learningKeys.vocabulary(activeScope, conversationId!), 'surface-v1'], async ({ signal }) => {
    const retryUnresolved = retryUnresolvedRef.current;
    retryUnresolvedRef.current = false;
    const path = `/api/conversations/${encodeURIComponent(conversationId!)}/vocabulary/candidates`;
    const input = await apiRequest<ConversationVocabularyInput & { vocabularyModel?: 'surface-v1' | 'legacy'; vocabularyPolicy?: string; inventoryVersion?: string }>(`${path}?mode=input&vocabularyModel=surface-v1`, { signal, onMetrics: vocabularyTiming('input') });
    const request = timedVocabularyRequest(input);
    // A POST with zero unknowns still lets the server confirm known-word credits.
    if (!request.newCandidateIds.length && input.vocabularyPolicy !== 'word-count-new-only-v1') return { ok: true as const, groups: [] as Candidate[], unresolvedCount: 0, vocabularyModel: input.vocabularyModel, vocabularyPolicy: input.vocabularyPolicy };
    const result = await apiRequest<{ ok: true; groups: Candidate[]; unresolvedCount?: number }>(path, { method: 'POST', body: JSON.stringify({ newCandidateIds: request.newCandidateIds, includeNewSenses: request.includeNewSenses, vocabularyModel: 'surface-v1', retryUnresolved }), signal, onMetrics: vocabularyTiming('candidates') });
    return { ...result, vocabularyModel: input.vocabularyModel, vocabularyPolicy: input.vocabularyPolicy };
  }) });
  function retryUnresolvedMeanings() {
    if (candidates.isFetching) return;
    retryUnresolvedRef.current = true;
    void candidates.refetch();
  }
  const [selected, setSelected] = useState<string[]>([]);
  const [savedWords, setSavedWords] = useState<SavedWord[]>([]);
  const visibleCandidates = useMemo(() => {
    const savedIds = new Set(savedWords.flatMap(word => word.candidateIds));
    return (candidates.data?.groups ?? []).filter(group => !group.candidateIds.every(id => savedIds.has(id)));
  }, [candidates.data?.groups, savedWords]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [achievementBatch, setAchievementBatch] = useState<{ scopeKey: string; items: AchievementUnlock[] }>({ scopeKey: '', items: [] });
  const [achievementConsumer] = useState(() => createScopedAchievementConsumer(setAchievementBatch));
  const scopeUserId = scope?.userId;
  const scopeProfileId = scope?.profileId;
  const currentAchievementScope = useMemo(() => scopeUserId && scopeProfileId ? { userId: scopeUserId, profileId: scopeProfileId } : null, [scopeProfileId, scopeUserId]);
  const consumeAchievement = useCallback((item: AchievementUnlock) => currentAchievementScope ? consumePendingAchievements([item], currentAchievementScope) : Promise.resolve(), [currentAchievementScope]);
  const selectedCandidateIds = useMemo(() => eligibleSummaryCandidateIds(visibleCandidates, selected), [visibleCandidates, selected]);
  const eligibleCandidates = useMemo(() => visibleCandidates.filter(isSummaryCandidateSelectable), [visibleCandidates]);
  const selectedEligibleCount = useMemo(() => eligibleCandidates.filter((item) => selected.includes(item.id)).length, [eligibleCandidates, selected]);
  const allSelected = eligibleCandidates.length > 0 && eligibleCandidates.every((item) => selected.includes(item.id));

  useEffect(() => {
    if (!currentAchievementScope) { achievementConsumer.cancel(); return; }
    void achievementConsumer.enter(currentAchievementScope);
    return () => achievementConsumer.cancel();
  }, [achievementConsumer, currentAchievementScope]);

  function toggle(candidate: Candidate) {
    if (saving || !isSummaryCandidateSelectable(candidate)) return;
    setSelected((current) => current.includes(candidate.id) ? current.filter((id) => id !== candidate.id) : [...current, candidate.id]);
  }

  function toggleAll() {
    if (saving) return;
    const eligibleIds = eligibleCandidates.map((candidate) => candidate.id);
    setSelected((current) => allSelected ? current.filter((id) => !eligibleIds.includes(id)) : [...new Set([...current, ...eligibleIds])]);
  }

  async function saveVocabulary() {
    if (saving || !conversationId || !selectedCandidateIds.length) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const data = await apiRequest<{ ok: true; savedCount?: number; newWordCount?: number; updatedWordCount?: number; rejectedCount?: number; savedWords?: SavedWord[] }>(`/api/conversations/${encodeURIComponent(conversationId)}/vocabulary`, { method: 'POST', body: JSON.stringify({ candidateIds: selectedCandidateIds, vocabularyModel: 'surface-v1' }), onMetrics: vocabularyTiming('save') });
      setNotice(formatSummarySaveResult(data, locale));
      const confirmed = data.savedWords ?? [];
      setSavedWords(current => {
        const merged = new Map(current.map(word => [JSON.stringify([word.wordId, word.translation]), word]));
        for (const word of confirmed) {
          const key = JSON.stringify([word.wordId, word.translation]);
          const previous = merged.get(key);
          merged.set(key, { ...word, candidateIds: [...new Set([...(previous?.candidateIds ?? []), ...word.candidateIds])] });
        }
        return [...merged.values()];
      });
      const confirmedIds = new Set(confirmed.flatMap(word => word.candidateIds));
      if (scope) queryClient.setQueryData<{ ok: true; groups: Candidate[] }>([...learningKeys.vocabulary(scope, conversationId), 'surface-v1'], current => current
        ? { ...current, groups: current.groups.filter(group => !group.candidateIds.every(id => confirmedIds.has(id))) } : current);
      setSelected(current => current.filter(id => !visibleCandidates.find(group => group.id === id)?.candidateIds.every(candidateId => confirmedIds.has(candidateId))));
      // Confirmation is ready; refresh dependent data without delaying the result.
      void summary.refetch();
      if (scope) void invalidateLearning(queryClient, scope, ['words']).catch(() => undefined);
    } catch (requestError) { setError(message(requestError, locale)); }
    finally { setSaving(false); }
  }

  if (!conversationId) return <Unavailable text={t('ml.summary.missingConversation')} />;
  const data = summary.data;
  const vocabularyPresentation = summaryVocabularyPresentation({ status: candidates.status, data: candidates.data });
  const hybrid = vocabularyPresentation.mode === 'hybrid';
  const confirmedRows = [...new Set(savedWords.map(word => word.wordId))].map(wordId => ({ id: wordId, displayText: savedWords.find(word => word.wordId === wordId)!.displayText, translation: [...new Set(savedWords.filter(word => word.wordId === wordId).map(word => word.translation))].join(" · ") }));
  const historyRows = summaryHistoryVocabularyRows(data?.words ?? [], data?.wordSensesUsage ?? [], candidates.data?.vocabularyPolicy);
  const practicedRows = historyRows.filter(word => !confirmedRows.some(confirmed => confirmed.id === word.id));
  const resultWords = mergeSummarySavedWords(confirmedRows, historyRows);
  const collectionPresentation = summaryCollectionPresentation({ candidateCount: visibleCandidates.length, savedWordCount: data?.words.length ?? 0 });
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.chat} />}>
        <ScreenHeader subtitle={data ? t('ml.summary.savedCalendar', { minutes: String(conversationDurationMinutes(data.conversation.fields.duration_seconds)) }) : t('ml.summary.preparingFeedback')} title={t('ml.summary.finished')} />
        {cleanupNotice ? <Text accessibilityLiveRegion="polite" style={styles.error}>{cleanupNotice}</Text> : null}
        {!scope || summary.isLoading ? <LoadingState section="chat" title={t('ml.summary.analyzing')} variant="inline" /> : null}
        {summary.error ? <Unavailable inline onRetry={() => void summary.refetch()} text={summary.error.message} /> : null}
        {data ? <>
          <View style={styles.celebration}><Mascot size={64} variant="full" /><View style={styles.flex}><Text style={styles.celebrationTitle}>{t('ml.summary.wellDone', { name: summaryLearnerName(data.user.fields, locale) })}</Text><Text style={styles.muted}>{data.topicTitle}</Text></View></View>
          <CollapsibleSection title={t('ml.summary.details')}><View style={styles.metrics}><Metric color={colors.brandText} icon="check-stamp" label={t('ml.summary.correctionScore')} value={`${data.dailyFeedback.fields.correction_score}/10`} /><Metric color={colors.info} icon="listening-bubble" label={t('ml.summary.newWords')} value={`+${data.dailyFeedback.fields.new_words_count}`} /><Metric color={colors.warning} icon="clock-timer" label={t('ml.summary.recurringErrors')} value={`${data.corrections.length}`} /><Metric color={colors.wordsText} icon="book-open" label={t('ml.summary.neverUsed')} value={`${data.unusedWordCount}`} /></View></CollapsibleSection>
          <View style={styles.section}><Text style={styles.sectionTitle}>{t(vocabularyPresentation.heading)}</Text>{vocabularyPresentation.description ? <Text style={styles.muted}>{t(vocabularyPresentation.description)}</Text> : null}{hybrid ? <>{confirmedRows.length ? <SavedVocabularyCard title={t('ml.summary.confirmedWords')} notice={notice} words={confirmedRows} /> : null}{practicedRows.length ? <SavedVocabularyCard hideTranslations title={t('ml.summary.practicedWords')} notice={null} words={practicedRows} /> : null}</> : vocabularyPresentation.history === 'saved' && resultWords.length ? <SavedVocabularyCard title={t('ml.summary.savedFromConversation')} notice={notice} words={resultWords} /> : null}{candidates.isLoading ? <View style={styles.analyzing}><ActivityIndicator color={colors.words} /><Text style={styles.muted}>{t('ml.summary.analyzingMeanings')}</Text></View> : null}{collectionPresentation.candidates === 'populated' ? <View style={styles.selectionHeader}><Text style={styles.candidateTitle}>{t('ml.summary.wordsUsed')}</Text><Pressable accessibilityRole="button" onPress={toggleAll}><Text style={styles.selectAll}>{allSelected ? t('ml.summary.deselectAll') : t('ml.summary.selectAll')}</Text></Pressable></View> : null}{visibleCandidates.map((candidate) => <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: isSummaryCandidateSelectable(candidate) && selected.includes(candidate.id), disabled: saving || !isSummaryCandidateSelectable(candidate) }} disabled={saving || !isSummaryCandidateSelectable(candidate)} key={candidate.id} onPress={() => toggle(candidate)} style={[styles.candidate, selected.includes(candidate.id) && styles.selectedCandidate, !isSummaryCandidateSelectable(candidate) && styles.disabled]}><View style={[styles.checkbox, selected.includes(candidate.id) && styles.checked]}>{selected.includes(candidate.id) ? <TalkitoIcon color={colors.surface} name="check" size={14} /> : null}</View><View style={styles.flex}><Text style={styles.candidateTitle}>{candidate.displayText}{candidate.occurrenceCount > 1 ? ` (${candidate.occurrenceCount}×)` : ''}</Text><Text style={styles.candidateTranslation}>{candidate.translation}</Text>{candidate.kind === 'new_sense_of_existing' ? <Text style={styles.meta}>{t('ml.summary.newSense', { translation: candidate.existingTranslation ?? '' })}</Text> : null}<Text style={styles.meta}>{!candidate.translation.trim() ? t('ml.summary.translationUnavailable') : !candidate.eligible ? t('ml.summary.correctedUse') : candidate.incorrectOccurrenceCount ? t('ml.summary.correctUses', { count: candidate.correctOccurrenceCount }) : summaryCandidateKindLabel(candidate.kind, locale)}</Text></View></Pressable>)}{collectionPresentation.candidates === 'empty' && candidates.isSuccess ? <Text style={styles.empty}>{t('ml.summary.noNewAvailable')}</Text> : null}{candidates.error ? <><Text accessibilityRole="alert" style={styles.error}>{candidates.error.message}</Text><ActionButton fullWidth label={t('common.retry')} onPress={() => void candidates.refetch()} section="chat" variant="outline" /></> : null}{Boolean(candidates.data?.unresolvedCount) ? <><Text accessibilityLiveRegion="polite" style={styles.error}>{t('ml.summary.unresolvedMeanings')}</Text><ActionButton busy={candidates.isFetching} fullWidth label={t('common.retry')} onPress={retryUnresolvedMeanings} section="chat" variant="outline" /></> : null}{notice && !resultWords.length ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}{error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}</View>

          <Text style={styles.sectionTitle}>{t('ml.summary.nextStep')}</Text>
          <SummaryPracticeActions words={data.words} />
          <ActionButton fullWidth label={t('ml.summary.viewCalendar')} onPress={() => router.push('/calendar')} section="chat" variant="outline" />
        </> : null}
      </ScrollView>
      {selectedCandidateIds.length ? <View style={styles.saveBar}><ActionButton busy={saving} busyLabel={t('ml.summary.savingWords')} disabled={!selectedCandidateIds.length} fullWidth icon={<TalkitoIcon name="book-open" size={28} />} label={t('ml.summary.saveSelected', { count: selectedEligibleCount })} onPress={() => void saveVocabulary()} /></View> : null}
      <AppBottomNav active="chat" />
      <AchievementToast
        achievements={currentAchievementScope && achievementBatch.scopeKey === achievementScopeKey(currentAchievementScope) ? achievementBatch.items : []}
        key={currentAchievementScope ? achievementScopeKey(currentAchievementScope) : 'no-achievement-scope'}
        onPresented={consumeAchievement}
        scopeKey={currentAchievementScope ? achievementScopeKey(currentAchievementScope) : undefined}
      />
    </SafeAreaView>
  );
}

function Metric({ value, label, color, icon }: { value: string; label: string; color: string; icon: 'check-stamp' | 'listening-bubble' | 'clock-timer' | 'book-open' }) { return <View style={styles.metric}><TalkitoIcon name={icon} size={42} /><Text style={[styles.metricValue, { color }]}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>; }
function Unavailable({ text, inline = false, onRetry }: { text: string; inline?: boolean; onRetry?: () => void }) { const { t } = useUiLanguage(); return <SafeAreaView style={inline ? styles.inlineUnavailable : styles.unavailable}><EmptyState centered description={text} talkitoIcon="alert-badge" title={t('ml.summary.unavailable')}>{onRetry ? <ActionButton fullWidth label={t('common.retry')} onPress={onRetry} section="chat" /> : null}<ActionButton fullWidth label={t('ml.summary.chooseTopic')} onPress={() => router.replace('/home')} /><ActionButton fullWidth label={t('ml.summary.backChat')} onPress={() => router.replace('/chat')} section="chat" variant="outline" /></EmptyState></SafeAreaView>; }
function message(error: unknown, locale: InterfaceLocale) { return error instanceof Error ? error.message : translateUi(locale, 'ml.common.actionFailed'); }
const styles = StyleSheet.create({
  saveBar: { padding: 12, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 35, gap: 21 }, muted: { color: colors.muted, lineHeight: 20 }, celebration: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: radii.large, backgroundColor: colors.brandSoft, borderWidth: 2, borderColor: '#C6EE9D' }, check: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 26, backgroundColor: colors.brandSoft }, flex: { flex: 1 }, celebrationTitle: { color: colors.text, fontSize: 19, fontWeight: '900' }, metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 }, metric: { width: '48%', minHeight: 105, padding: 13, justifyContent: 'space-between', borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, metricValue: { fontSize: 27, fontWeight: '900' }, metricLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' }, section: { gap: 11 }, sectionTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, feedback: { gap: 13, padding: 17, backgroundColor: colors.surface, borderRadius: radii.large, borderWidth: 1, borderColor: colors.line }, feedbackText: { color: colors.text, fontSize: 15, lineHeight: 22 }, divider: { height: 1, backgroundColor: colors.line }, analyzing: { padding: 22, alignItems: 'center', gap: 9 }, selectionHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, selectAll: { color: colors.chatText, fontWeight: '900' }, candidate: { minHeight: 75, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 11, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, selectedCandidate: { backgroundColor: colors.wordsSoft, borderColor: colors.words }, checkbox: { width: 25, height: 25, alignItems: 'center', justifyContent: 'center', borderRadius: 7, borderWidth: 2, borderColor: colors.lineDeep }, checked: { backgroundColor: colors.words, borderColor: colors.words }, candidateTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, candidateTranslation: { color: colors.wordsText, fontWeight: '700', marginTop: 2 }, meta: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 3 }, disabled: { opacity: 0.4 }, notice: { padding: 12, color: colors.brandText, backgroundColor: colors.brandSoft, borderRadius: radii.small, fontWeight: '800' }, error: { padding: 12, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small, fontWeight: '800' }, empty: { padding: 18, color: colors.muted, textAlign: 'center', backgroundColor: colors.surface, borderRadius: radii.medium }, unavailable: { flex: 1, padding: 28, alignItems: 'center', justifyContent: 'center', gap: 14, backgroundColor: colors.background }, inlineUnavailable: { padding: 24, alignItems: 'center', gap: 12, borderRadius: radii.large, backgroundColor: colors.surface },
});
