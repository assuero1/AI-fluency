import type { WordFilter, WordsListItem, WordsResponse } from '@talkito/contracts';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { interruptSynthesizedSpeech, playSynthesizedSpeech } from '@/api/speech';
import { useScopedPlaybackRate } from '@/audio/use-playback-rate';
import { getSupabaseClient } from '@/auth/client';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useManualRefresh } from '@/components/useManualRefresh';
import { WordRow } from '@/features/words/WordRow';
import { WordsPagination } from '@/features/words/WordsPagination';
import { WordsSummary } from '@/features/words/WordsSummary';
import { createPronunciationController, initialWordsControls, keepPreviousWordsPage, reduceWordsControls, resolveWordsViewState, runLatestPronunciation, transitionWordsPagination, type WordsPaginationState } from '@/features/words/controller';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

export function WordsScreen() {
  const { t, locale } = useUiLanguage();
  const formatNumber = new Intl.NumberFormat(locale).format;
  const filters: { key: WordFilter; label: string }[] = [
    { key: 'all', label: t('ml.words.filterAll') },
    { key: 'recent', label: t('ml.words.filterRecent') },
    { key: 'review', label: t('ml.words.filterReview') },
    { key: 'corrected', label: t('ml.words.filterCorrected') },
  ];
  const scope = useLearningScope();
  const playbackRate = useScopedPlaybackRate(scope);
  const [controls, dispatchControls] = useReducer(reduceWordsControls, initialWordsControls);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [pronunciationController] = useState(createPronunciationController);
  const listRef = useRef<FlatList<WordsListItem>>(null);
  const paginationState = useRef<WordsPaginationState>({ confirmedPage: 1, pendingPage: null, requestedPage: 1 });
  const reportedContentKey = useRef('');
  const { filter, page, queryText, search } = controls;

  useEffect(() => {
    const timer = setTimeout(() => dispatchControls({ type: 'search-submitted' }), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useQuery({
    ...learningQueryOptions(
      scope,
      (activeScope) => learningKeys.words(activeScope, filter, queryText, page),
      ({ signal }) => requestWordsPage(filter, queryText, page, signal),
    ),
    placeholderData: keepPreviousWordsPage,
  });
  const manualRefresh = useManualRefresh(query.refetch);

  const confirmedResponsePage = query.data?.page;
  useEffect(() => {
    if (!confirmedResponsePage) return;
    const transition = transitionWordsPagination(paginationState.current, {
      type: 'page-confirmed',
      page: confirmedResponsePage,
      isPlaceholderData: query.isPlaceholderData,
    });
    paginationState.current = transition.state;
    if (transition.effect === 'scroll-to-top') listRef.current?.scrollToOffset({ animated: true, offset: 0 });
  }, [confirmedResponsePage, query.isPlaceholderData]);

  useEffect(() => {
    if (!query.data || query.isPlaceholderData) return;
    const key = `${filter}:${queryText}:${query.data.page}`;
    if (reportedContentKey.current === key) return;
    reportedContentKey.current = key;
    console.info(JSON.stringify({
      event: 'words_mobile_first_content',
      filter,
      page: query.data.page,
      returnedWords: query.data.words.length,
      firstContentAfterDataMs: Math.max(0, Date.now() - query.dataUpdatedAt),
    }));
  }, [filter, query.data, query.dataUpdatedAt, query.isPlaceholderData, queryText]);

  const notePageRequest = useCallback((nextPage: number) => {
    paginationState.current = transitionWordsPagination(paginationState.current, { type: 'page-requested', page: nextPage }).state;
  }, []);

  const changeSearch = useCallback((value: string) => {
    notePageRequest(1);
    dispatchControls({ type: 'search-changed', value });
  }, [notePageRequest]);

  const changeFilter = useCallback((value: WordFilter) => {
    notePageRequest(1);
    dispatchControls({ type: 'filter-changed', filter: value });
  }, [notePageRequest]);

  const submitSearch = useCallback(() => {
    notePageRequest(1);
    dispatchControls({ type: 'search-submitted' });
  }, [notePageRequest]);

  const changePage = useCallback((nextPage: number) => {
    notePageRequest(nextPage);
    dispatchControls({ type: 'page-changed', page: nextPage });
  }, [notePageRequest]);

  const openWord = useCallback((wordId: string) => {
    router.push({ pathname: '/word', params: { wordId } });
  }, []);

  const languageCode = query.data?.languageCode ?? 'en';
  const speechOwnerPrefix = `word:${scope?.userId}:${scope?.profileId}`;

  const pronounce = useCallback((word: WordsListItem) => runLatestPronunciation({
    locale,
    controller: pronunciationController,
    wordId: word.id,
    interruptPrevious: interruptSynthesizedSpeech,
    getAccessToken: async () => {
      const { data } = await getSupabaseClient().auth.getSession();
      return data.session?.access_token ?? null;
    },
    play: async (accessToken) => {
      return playSynthesizedSpeech({
        text: word.displayText,
        languageCode,
        accessToken,
        rate: playbackRate,
        ownerId: `${speechOwnerPrefix}:${word.id}`,
      });
    },
    onError: setAudioError,
    onSpeakingChange: setSpeakingId,
  }), [languageCode, locale, playbackRate, pronunciationController, speechOwnerPrefix]);

  const renderWord = useCallback(({ item }: { item: WordsListItem }) => (
    <WordRow isSpeaking={speakingId === item.id} onOpen={openWord} onPronounce={pronounce} word={item} />
  ), [openWord, pronounce, speakingId]);

  const data = query.data;
  const viewState = resolveWordsViewState({
    hasData: Boolean(data),
    isFetching: query.isFetching,
    isPlaceholderData: query.isPlaceholderData,
    isSuccess: query.isSuccess,
    wordCount: data?.words.length ?? 0,
  });

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <FlatList
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
        data={data?.words ?? []}
        ItemSeparatorComponent={WordSeparator}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(word) => word.id}
        ListEmptyComponent={viewState.showEmpty ? (
          <EmptyState centered description={t('ml.words.emptyDescription')} talkitoIcon="book-open" title={t('ml.words.emptyTitle')} />
        ) : null}
        ListFooterComponent={data ? <WordsPagination disabled={viewState.isUpdating} onPageChange={changePage} page={data.page} totalPages={data.totalPages} /> : null}
        ListHeaderComponent={(
          <View style={styles.header}>
            <ScreenHeader title={t('ml.words.title')} subtitle={data ? t('ml.words.saved', { count: data.summary.totalWords }) : t('ml.words.loading')} />
            <View accessibilityRole="search" style={styles.searchBox}>
              <TalkitoIcon name="search" size={20} />
              <TextInput accessibilityLabel={t('ml.words.search')} maxLength={80} onChangeText={changeSearch} onSubmitEditing={submitSearch} placeholder={t('ml.words.search')} placeholderTextColor={colors.muted} returnKeyType="search" style={styles.searchInput} value={search} />
              <Pressable accessibilityRole="button" onPress={submitSearch} style={styles.searchButton}><Text style={styles.searchButtonText}>{t('ml.words.searchButton')}</Text></Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.filters} horizontal showsHorizontalScrollIndicator={false}>
              {filters.map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === item.key }} key={item.key} onPress={() => changeFilter(item.key)} style={[styles.filter, filter === item.key && styles.activeFilter]}><Text style={[styles.filterText, filter === item.key && styles.activeFilterText]}>{item.label}</Text></Pressable>)}
            </ScrollView>

            {data ? <>
              <View style={styles.flashcardEntry}>
                <View style={styles.flashcardTop}>
                  <TalkitoIcon name="brain" size={124} />
                  <View style={styles.flex}>
                    <View style={styles.eyebrowRow}><TalkitoIcon name="sparkles" size={24} /><Text style={styles.eyebrow}>{t('ml.words.smartReview')}</Text></View>
                    <Text style={styles.flashcardTitle}>{t('ml.words.trainCards')}</Text>
                    <Text style={styles.flashcardMeta}>{data.dailyQueue && data.dailyQueue.dueCount + data.dailyQueue.newCount > 0 ? t('ml.words.todayQueue', { due: formatNumber(data.dailyQueue.dueCount), new: formatNumber(data.dailyQueue.newCount) }) : t('ml.words.vocabularyCards')}</Text>
                  </View>
                </View>
                <ActionButton fullWidth label={t('ml.words.trainNow')} onPress={() => router.push('/flashcards')} section="words" />
              </View>
              <WordsSummary summary={data.summary} />
            </> : null}
            {!scope || query.isLoading ? <View style={styles.loading}><ActivityIndicator color={colors.words} /><Text style={styles.muted}>{t('ml.words.loadingEllipsis')}</Text></View> : null}
            {query.error ? <View accessibilityLiveRegion="assertive" style={styles.error}><Text style={styles.errorText}>{query.error.message}</Text><Pressable accessibilityRole="button" onPress={() => void query.refetch()}><Text style={styles.retry}>{t('common.retry')}</Text></Pressable></View> : null}
            {audioError ? <View accessibilityLiveRegion="polite" style={styles.error}><Text style={styles.errorText}>{audioError}</Text></View> : null}
            {viewState.isUpdating ? <View accessibilityLiveRegion="polite" style={styles.updating}><ActivityIndicator color={colors.words} size="small" /><Text style={styles.updatingText}>{t('ml.words.updating')}</Text></View> : null}
          </View>
        )}
        refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.words} />}
        renderItem={renderWord}
        ref={listRef}
        showsVerticalScrollIndicator={false}
      />
      <AppBottomNav active="words" />
    </SafeAreaView>
  );
}

function WordSeparator() { return <View style={styles.separator} />; }

function requestWordsPage(filter: WordFilter, queryText: string, page: number, signal: AbortSignal) {
  return apiRequest<WordsResponse>(`/api/words?filter=${filter}&q=${encodeURIComponent(queryText)}&page=${page}`, {
    signal,
    onMetrics: (metrics) => console.info(JSON.stringify({ event: 'words_mobile_response', filter, page, ...metrics })),
  });
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, content: { paddingHorizontal: 22, paddingTop: 18, paddingBottom: 12 }, header: { gap: 18, paddingBottom: spacing[4] }, flex: { minWidth: 0, flex: 1 },
  muted: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 14, lineHeight: 20 }, loading: { alignItems: 'center', gap: spacing[3], paddingVertical: 38 },
  error: { gap: spacing[2], padding: spacing[4], borderRadius: radii.medium, backgroundColor: colors.dangerSoft }, errorText: { color: colors.dangerText, fontFamily: fontFamilies.bold, fontSize: 14, lineHeight: 20 }, retry: { color: colors.chatText, fontFamily: fontFamilies.extrabold, fontSize: 15 },
  flashcardEntry: { gap: 10, padding: 18, borderRadius: radii.large, backgroundColor: colors.wordsSoft, borderWidth: 1, borderColor: colors.line }, flashcardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 }, eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 5 }, eyebrow: { color: colors.wordsText, fontFamily: fontFamilies.bold, fontSize: 13 }, flashcardTitle: { marginTop: 2, color: colors.text, fontFamily: fontFamilies.bold, fontSize: 17, lineHeight: 22 }, flashcardMeta: { marginTop: 2, color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 12, lineHeight: 17 },
  searchBox: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface }, searchInput: { minWidth: 0, flex: 1, paddingVertical: 10, color: colors.text, fontFamily: fontFamilies.semibold, fontSize: 16 }, searchButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radii.small, backgroundColor: colors.wordsSoft }, searchButtonText: { color: colors.wordsText, fontFamily: fontFamilies.bold, fontSize: 13 },
  filters: { gap: 10, paddingRight: spacing[4] }, filter: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface }, activeFilter: { borderColor: colors.brandSoft, backgroundColor: colors.brandSoft }, filterText: { color: colors.muted, fontFamily: fontFamilies.extrabold, fontSize: 14 }, activeFilterText: { color: colors.brandDeep },
  updating: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2] }, updatingText: { color: colors.wordsText, fontFamily: fontFamilies.semibold, fontSize: 13 }, separator: { height: 10 },
});
