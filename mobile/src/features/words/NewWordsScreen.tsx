import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { ApiRequestError } from '@/api/errors';
import { createIdempotencySlot } from '@/api/idempotency';
import { invalidateLearning, invalidateTrainingOutcome } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { stopAllSegmentedSpeech } from '@/audio/SegmentedSpeechPlayer';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LoadingState } from '@/components/LoadingState';
import { Mascot } from '@/components/Mascot';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { AchievementToast, acknowledgeTransientAchievement } from '@/features/gamification/AchievementToast';
import { playFeedback } from '@/features/gamification/feedback';
import { stopSpeechRecognition } from '@/speech/SpeechInput';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { useUiLanguage } from '@/i18n/LanguageProvider';

import {
  buildNewWordsResultActions,
  buildNewWordsStartRequest,
  decideNewWordsSessionView,
  type NewWordPreview,
  type NewWordsJudgment,
  type NewWordsSentence,
} from './contract';
import { NewWordsPractice, type NewWordsAttemptPayload } from './NewWordsPractice';
import { NewWordsResult, type NewWordsResultData } from './NewWordsResult';
import { NewWordsReveal } from './NewWordsReveal';
import { invalidateNewWordsAbandonOutcome } from './new-words-outcome';
import { judgeWithLostResponseReconciliation } from './new-words-transport';
import { useNewWordsResponseTime } from './useNewWordsResponseTime';

type ReadySession = {
  nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode;
  preparing: false;
  failed?: false;
  sessionId: string;
  answeredCount: number;
  answeredSentenceIds: string[];
  nextSentenceId: string;
  languageCode: string;
  sentences: NewWordsSentence[];
  languageName: string;
  words: NewWordPreview[];
};
type ActiveSession =
  | { preparing: true; sessionId: string; requestedWordCount: number; generationStage?: 'queued' | 'generating' | 'persisting' }
  | { preparing: false; failed: true; sessionId: string; failedReason?: string }
  | ReadySession;
type JudgeResponse = { ok: true; attempt: { judgment: NewWordsJudgment; senseCreated: boolean } };

export function NewWordsScreen() {
  const { t, nativeLanguageCode: accountNativeLanguage } = useUiLanguage();
  const PREPARING_TIPS = [t('ml.new.tip1'), t('ml.new.tip2'), t('ml.new.tip3'), t('ml.new.tip4')];
  const scope = useLearningScope();
  const queryClient = useQueryClient();
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [judgment, setJudgment] = useState<NewWordsJudgment | null>(null);
  const [senseCreated, setSenseCreated] = useState(false);
  const [localAnsweredIds, setAnsweredIds] = useState<string[] | null>(null);
  const [enteredSessionId, setEnteredSessionId] = useState<string | null>(null);
  const [practiceStartedSessionId, setPracticeStartedSessionId] = useState<string | null>(null);
  const [revealExitOpen, setRevealExitOpen] = useState(false);
  const [result, setResult] = useState<NewWordsResultData | null>(null);
  const attemptIds = useRef(createIdempotencySlot()).current;
  const completionIds = useRef(createIdempotencySlot()).current;
  const opening = useRef<{ sessionId: string; tapAt: number; polls: number } | null>(null);
  const query = useQuery({
    ...learningQueryOptions(scope, learningKeys.newWords, ({ signal }) => apiRequest<{ ok: true; activeSession: ActiveSession | null }>('/api/practice/new-words', { signal })),
    refetchInterval: (snapshot) => snapshot.state.data?.activeSession?.preparing ? 2_500 : false,
  });
  const session = query.data?.activeSession;
  useEffect(() => {
    if (!session || !opening.current || opening.current.sessionId !== session.sessionId) return;
    if (session.preparing) {
      opening.current.polls += 1;
      return;
    }
    console.info('learning_latency', { type: 'new_words', stage: session.failed ? 'failed' : 'first_card',
      session_id: session.sessionId, duration_ms: Math.round(performance.now() - opening.current.tapAt), polls: opening.current.polls });
    opening.current = null;
  }, [session]);
  const readySession = session && !session.preparing && !session.failed ? session : null;
  const sessionNativeLanguage = readySession?.nativeLanguageCode ?? 'pt-BR';
  const sessionView = readySession ? decideNewWordsSessionView(readySession, enteredSessionId) : null;
  const answeredIds = localAnsweredIds ?? readySession?.answeredSentenceIds ?? [];
  const showReveal = Boolean(
    readySession
    && sessionView === 'practice'
    && readySession.answeredSentenceIds.length === 0
    && practiceStartedSessionId !== readySession.sessionId,
  );
  const activeCurrentId = result || showReveal || sessionView !== 'practice' ? null : currentId ?? readySession?.nextSentenceId ?? null;
  const current = readySession?.sentences.find((sentence) => sentence.id === activeCurrentId) ?? null;
  const currentIndex = current ? readySession?.sentences.findIndex((sentence) => sentence.id === current.id) ?? -1 : -1;
  const nextSentence = readySession && currentIndex >= 0 ? readySession.sentences[currentIndex + 1] ?? null : null;
  const targetWord = current ? readySession?.words.find((word) => (
    word.wordId === current.targetWordId
    && (!current.targetSenseId || word.senseId === current.targetSenseId)
  )) ?? null : null;
  const wordIndex = targetWord ? readySession?.words.findIndex((word) => word.wordId === targetWord.wordId) ?? -1 : -1;
  const activePractice = Boolean(readySession && current);
  const responseTime = useNewWordsResponseTime(current?.id ?? null, activePractice && !judgment && !busy);

  function resetLocalSession() {
    setEnteredSessionId(null);
    setPracticeStartedSessionId(null);
    setAnsweredIds(null);
    setCurrentId(null);
    setJudgment(null);
    setSenseCreated(false);
  }

  async function start() {
    const tapAt = performance.now();
    setBusy(true);
    setError(null);
    try {
      const data = await apiRequest<{ ok: true; sessionId: string }>('/api/practice/new-words', {
        method: 'POST', body: JSON.stringify(buildNewWordsStartRequest(count)),
        onMetrics: (metrics) => console.info('learning_latency', { type: 'new_words', stage: 'start_response', ...metrics }),
      });
      opening.current = { sessionId: data.sessionId, tapAt, polls: 0 };
      attemptIds.clear();
      completionIds.clear();
      setResult(null);
      resetLocalSession();
      setEnteredSessionId(data.sessionId);
      await query.refetch();
    } catch (startError) {
      if (startError instanceof ApiRequestError && startError.status === 409) {
        try {
          const snapshot = await query.refetch();
          if (snapshot.data?.activeSession) {
            setEnteredSessionId(snapshot.data.activeSession.sessionId);
            return;
          }
        } catch { /* Report the original start failure below. */ }
      }
      setError(message(startError, t('ml.new.prepareFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function submitAnswer(payload: NewWordsAttemptPayload) {
    if (!readySession || !current || judgment || busy) return;
    setCurrentId(current.id);
    setBusy(true);
    setError(null);
    const attemptKey = `${readySession.sessionId}:${current.id}`;
    try {
      const data: JudgeResponse = await judgeWithLostResponseReconciliation({
        payload: { ...payload, responseTimeMs: responseTime() },
        postJudge,
        refetchActiveSession: async () => (await query.refetch()).data?.activeSession ?? null,
        isRetryable: (requestError) => requestError instanceof ApiRequestError && requestError.retryable,
      });
      attemptIds.clear(attemptKey);
      setJudgment(data.attempt.judgment);
      setSenseCreated(Boolean(data.attempt.senseCreated));
      setAnsweredIds((ids) => {
        const currentIds = ids ?? readySession.answeredSentenceIds;
        return currentIds.includes(current.id) ? currentIds : [...currentIds, current.id];
      });
      const verdict = data.attempt.judgment.verdict;
      void playFeedback(verdict === 'incorrect' ? 'wrong' : 'correct');
    } catch (requestError) {
      setError(message(requestError, t('ml.new.evaluateFailed')));
    } finally {
      setBusy(false);
    }
  }

  function postJudge(payload: NewWordsAttemptPayload) {
    return apiRequest<JudgeResponse>('/api/practice/new-words/judge', {
      method: 'POST', body: JSON.stringify(payload),
    });
  }

  async function advance() {
    if (!readySession || !current || !judgment || busy) return;
    const completed = new Set([...answeredIds, current.id]);
    const next = readySession.sentences.find((sentence) => !completed.has(sentence.id));
    if (next) {
      setCurrentId(next.id);
      setJudgment(null);
      setSenseCreated(false);
      setError(null);
      return;
    }
    await complete(readySession);
  }

  async function complete(target: ReadySession) {
    const startedAt = performance.now();
    setBusy(true);
    setError(null);
    const completionKey = target.sessionId;
    try {
      const data = await apiRequest<{ ok: true } & NewWordsResultData>('/api/practice/new-words/complete', {
        method: 'POST',
        body: JSON.stringify({ sessionId: target.sessionId, clientCompletionId: completionIds.get(completionKey) }),
        onMetrics: (metrics) => console.info('learning_latency', { type: 'new_words', stage: 'complete_response', session_id: target.sessionId, ...metrics }),
      });
      completionIds.clear(completionKey);
      attemptIds.clear();
      setResult({ ...data, words: data.words.map(word => ({ ...word, kind: target.words.find(preview => preview.wordId === word.wordId && preview.senseId === word.senseId)?.kind })) });
      setCurrentId(null);
      setJudgment(null);
      console.info('learning_latency', { type: 'new_words', stage: 'result', session_id: target.sessionId, duration_ms: Math.round(performance.now() - startedAt) });
      if (scope) void invalidateTrainingOutcome(queryClient, scope, { wordIds: data.words.map((word) => word.wordId) }).catch(() => undefined);
    } catch (requestError) {
      setError(message(requestError, t('ml.new.completeFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function abandon(sessionId: string) {
    const abandonSnapshot = readySession?.sessionId === sessionId
      ? { answeredSentenceIds: answeredIds, sentences: readySession.sentences }
      : { answeredSentenceIds: [] as string[], sentences: [] as NewWordsSentence[] };
    setBusy(true);
    setError(null);
    await Promise.all([
      stopSpeechRecognition().catch(() => undefined),
      stopAllSegmentedSpeech().catch(() => undefined),
    ]);
    try {
      await apiRequest('/api/practice/new-words/abandon', {
        method: 'POST', body: JSON.stringify({ sessionId }),
      });
      attemptIds.clear();
      completionIds.clear();
      setResult(null);
      resetLocalSession();
      if (scope) await invalidateNewWordsAbandonOutcome(queryClient, scope, abandonSnapshot);
      await query.refetch();
    } catch (requestError) {
      setError(message(requestError, t('review.abandonFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function reviewInCards() {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const actions = buildNewWordsResultActions(result.words.map((word) => word.wordId));
      await apiRequest('/api/practice/flashcards', { method: 'POST', body: JSON.stringify(actions.flashcards) });
      if (scope) await invalidateLearning(queryClient, scope, ['flashcards', 'queue', 'home']);
      router.replace({ pathname: '/flashcards', params: { autoResume: '1' } });
    } catch (requestError) {
      setError(message(requestError, t('ml.new.cardsFailed')));
      setBusy(false);
    }
  }

  async function learnMore() {
    setBusy(true);
    setError(null);
    try {
      setResult(null);
      resetLocalSession();
      await query.refetch();
    } catch (requestError) {
      setError(message(requestError, t('ml.new.returnFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function practiceInConversation() {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const actions = buildNewWordsResultActions(result.words.map((word) => word.wordId));
      const data = await apiRequest<{ ok: true; conversation: { id: string } }>('/api/conversations/start', {
        method: 'POST',
        body: JSON.stringify({
          vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1', title: t('ml.new.practiceConversationTitle'), mode: 'review_words', source: 'new_words',
          interactionMode: 'conversation', targetUserMessageCount: 0, ...actions.conversation,
        }),
      });
      router.replace({ pathname: '/chat', params: { conversationId: data.conversation.id } });
    } catch (requestError) {
      setError(message(requestError, t('home.startFailed')));
      setBusy(false);
    }
  }

  return (
    <SafeAreaView edges={activePractice || showReveal ? ['top', 'bottom'] : ['top']} style={styles.safe}>
      <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        {readySession && showReveal ? (
          <NewWordsReveal
            languageCode={readySession.languageCode}
            sessionNativeLanguageCode={sessionNativeLanguage}
            onExit={() => setRevealExitOpen(true)}
            onStartPractice={() => {
              setPracticeStartedSessionId(readySession.sessionId);
              setCurrentId(readySession.nextSentenceId || readySession.sentences[0]?.id || null);
            }}
            words={readySession.words}
          />
        ) : <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
          {session?.preparing ? (
            <LoadingState
              note={session.generationStage === 'queued'
                ? t('ml.new.preparingGeneration')
                : session.generationStage === 'persisting'
                  ? t('ml.new.savingSentences')
                  : t('ml.new.aiPreparing', { count: session.requestedWordCount })}
              section="words"
              tips={PREPARING_TIPS}
              title={t('ml.new.preparingSentences')}
            />
          ) : null}

          {!session?.preparing && !activePractice && !showReveal && !result ? (
            <>
              <ScreenHeader subtitle={t('ml.new.subtitle')} title={t('ml.new.learn')} />
              <View style={styles.hero}>
                <Mascot size={86} variant="full" role="professor" />
                <Text style={styles.heroTitle}>{t('ml.new.expand')}</Text>
                <Text style={styles.centerText}>{t('ml.new.discover')}</Text>
              </View>
            </>
          ) : null}

          {!scope || query.isLoading ? <ActivityIndicator color={colors.words} /> : null}

          {session && !session.preparing && session.failed ? (
            <View style={styles.errorCard}>
              <Text style={styles.sectionTitle}>{t('ml.new.createFailed')}</Text>
              <Text style={styles.centerText}>{session.failedReason ?? t('ml.new.tryLater')}</Text>
              <ActionButton busy={busy} fullWidth label={t('common.retry')} onPress={() => void start()} section="words" variant="outline" />
            </View>
          ) : null}

          {readySession && (sessionView === 'resume' || sessionView === 'resume-complete') ? (
            <View style={styles.resumeCard}>
              {accountNativeLanguage !== sessionNativeLanguage ? <Text style={styles.centerText}>{t('practice.originalLanguage', { language: t(`language.${sessionNativeLanguage}`) })}</Text> : null}
              <Text style={styles.sectionTitle}>{t('ml.new.inProgress')}</Text>
              <Text style={styles.centerText}>{sessionView === 'resume-complete' ? t('ml.new.resumeComplete') : t('ml.new.resumeProgress', { done: String(readySession.answeredCount), total: String(readySession.sentences.length) })}</Text>
              <ActionButton
                busy={busy}
                fullWidth
                label={t('ml.new.continueSession')}
                onPress={() => {
                  setEnteredSessionId(readySession.sessionId);
                  if (sessionView === 'resume-complete') void complete(readySession);
                }}
                section="words"
              />
              <ActionButton disabled={busy} fullWidth label={t('review.abandonShort')} onPress={() => void abandon(readySession.sessionId)} section="words" variant="danger" />
            </View>
          ) : null}

          {readySession && sessionView === 'complete' && !result ? (
            <View style={styles.resumeCard}>
              <Text style={styles.sectionTitle}>{t('ml.new.readyComplete')}</Text>
              <Text style={styles.centerText}>{t('ml.new.allAnswered')}</Text>
              <ActionButton busy={busy} fullWidth label={t('ml.new.viewResult')} onPress={() => void complete(readySession)} section="words" />
            </View>
          ) : null}

          {readySession && current ? (
            <NewWordsPractice
              answeredCount={answeredIds.length}
              busy={busy}
              clientAttemptId={attemptIds.get(`${readySession.sessionId}:${current.id}`)}
              error={error}
              judgment={judgment}
              key={current.id}
              languageCode={readySession.languageCode}
              nativeLanguageCode={readySession.nativeLanguageCode}
              nextSentence={nextSentence}
              onAbandon={() => abandon(readySession.sessionId)}
              onAdvance={() => void advance()}
              onSubmit={(payload) => void submitAnswer(payload)}
              senseCreated={senseCreated}
              sentence={current}
              sentenceCount={readySession.sentences.length}
              sessionId={readySession.sessionId}
              word={targetWord}
              wordCount={readySession.words.length}
              wordIndex={wordIndex}
            />
          ) : null}

          {result ? (
            <NewWordsResult
              busy={busy}
              celebrationKey={`new-words:${session?.sessionId ?? readySession?.sessionId ?? 'unknown'}:complete`}
              onBackToWords={() => router.replace('/words')}
              onLearnMore={() => void learnMore()}
              onReviewCards={() => void reviewInCards()}
              onUseInConversation={() => void practiceInConversation()}
              result={result}
              scopeKey={scope ? `${scope.userId}:${scope.profileId}` : 'unknown'}
            />
          ) : null}

          {!result && !session ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t('ml.new.howMany')}</Text>
              <View accessibilityRole="radiogroup" style={styles.counts}>
                {[1, 3, 5, 8].map((value) => (
                  <Pressable accessibilityRole="radio" accessibilityState={{ selected: count === value }} key={value} onPress={() => setCount(value)} style={[styles.count, count === value && styles.activeCount]}>
                    <Text style={[styles.countValue, count === value && styles.activeCountText]}>{value}</Text>
                    <Text style={styles.countMeta}>{t('ml.new.wordSentences', { count: value, sentences: String(value * 6) })}</Text>
                  </Pressable>
                ))}
              </View>
              <ActionButton busy={busy} busyLabel={t('ml.new.preparingSentences')} fullWidth icon={<TalkitoIcon name="sparkles" size={28} />} label={t('ml.new.startCount', { count })} onPress={() => void start()} section="words" />
              <Text style={styles.centerText}>{t('ml.new.sixSentences')}</Text>
            </View>
          ) : null}

          {query.error ? <Text accessibilityRole="alert" style={styles.errorText}>{query.error.message}</Text> : null}
          {!activePractice && error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
        </ScrollView>}
      </KeyboardAvoidingView>
      {!activePractice && !showReveal && !session?.preparing && !busy ? <AppBottomNav active="newWords" /> : null}
      <AchievementToast key={result ? `new-words:${result.wordCount}:${result.sentenceCount}` : 'new-words:none'} achievements={result?.achievementsUnlocked ?? []} onPresented={acknowledgeTransientAchievement} scopeKey={scope ? `${scope.userId}:${scope.profileId}` : undefined} />
      <ConfirmDialog
        busy={busy}
        cancelLabel={t('ml.new.continueDiscovering')}
        confirmLabel={t('practice.abandon')}
        description={t('ml.new.exitPermanent')}
        onCancel={() => setRevealExitOpen(false)}
        onConfirm={() => {
          setRevealExitOpen(false);
          if (readySession) void abandon(readySession.sessionId);
        }}
        section="words"
        title={t('practice.exitQuestion')}
        visible={revealExitOpen}
      />
    </SafeAreaView>
  );
}

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { padding: spacing[5], paddingBottom: spacing[8], gap: spacing[5] },
  hero: { alignItems: 'center', gap: spacing[3], padding: spacing[6], borderWidth: 2, borderColor: colors.wordsSoft, borderRadius: radii.large, backgroundColor: colors.wordsSoft },
  heroTitle: { color: colors.wordsText, fontFamily: fontFamilies.black, fontSize: 22 },
  centerText: { color: colors.muted, fontFamily: fontFamilies.medium, lineHeight: 21, textAlign: 'center' },
  section: { gap: spacing[4] },
  sectionTitle: { color: colors.text, fontFamily: fontFamilies.black, fontSize: 19, textAlign: 'center' },
  counts: { flexDirection: 'row', gap: spacing[2] },
  count: { flex: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center', padding: spacing[2], borderWidth: 2, borderColor: colors.line, borderRadius: radii.medium, backgroundColor: colors.surface },
  activeCount: { borderColor: colors.words, backgroundColor: colors.wordsSoft },
  countValue: { color: colors.muted, fontFamily: fontFamilies.black, fontSize: 21 },
  activeCountText: { color: colors.wordsText },
  countMeta: { marginTop: 2, color: colors.muted, fontFamily: fontFamilies.medium, fontSize: 10, textAlign: 'center' },
  resumeCard: { gap: spacing[3], padding: spacing[5], borderWidth: 2, borderColor: colors.brand, borderRadius: radii.large, backgroundColor: colors.brandSoft },
  errorCard: { gap: spacing[3], padding: spacing[5], borderRadius: radii.large, backgroundColor: colors.dangerSoft },
  errorText: { padding: spacing[3], color: colors.dangerText, fontFamily: fontFamilies.bold, borderRadius: radii.small, backgroundColor: colors.dangerSoft },
});
