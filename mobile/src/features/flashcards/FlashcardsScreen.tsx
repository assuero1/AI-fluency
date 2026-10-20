import { translateUi, isTargetLanguageCode, type NativeLanguageCode, type InterfaceLocale } from "@talkito/contracts";
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { AppText as Text } from '@/components/AppText';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { SafeAreaView } from 'react-native-safe-area-context';
import { comboAfterAnswer, initialComboState, type ComboState } from '@talkito/contracts';

import { apiRequest } from '@/api/client';
import { ApiRequestError } from '@/api/errors';
import { createIdempotencySlot } from '@/api/idempotency';
import { invalidateLearning, invalidateTrainingOutcome } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { interruptSynthesizedSpeech, playReviewSpeech } from '@/api/speech';
import { audioCoordinator } from '@/audio/AudioCoordinator';
import { useScopedPlaybackRate } from '@/audio/use-playback-rate';
import { getSupabaseClient } from '@/auth/client';
import { useLearningScope } from '@/auth/learning-session';
import { AppBottomNav } from '@/components/AppBottomNav';
import { ActionButton } from '@/components/ActionButton';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AchievementToast, acknowledgeTransientAchievement, type AchievementUnlock } from '@/features/gamification/AchievementToast';
import { feedbackForCombo, playFeedback } from '@/features/gamification/feedback';
import { SpeechInput, stopSpeechRecognition } from '@/speech/SpeechInput';
import { colors, radii } from '@/theme/tokens';
import {
  FLASHCARD_ANSWER_MAX_LENGTH,
  advanceQueue,
  compareCardAnswer,
  createFlashcardMediaBoundary,
  createQueue,
  flashcardAnswerLocale,
  isFlashcardAutoForgot,
  rebuildFlashcardCombo,
  rebuildQueue,
  removeAbandonedFlashcardSession,
  runFlashcardAbandon,
  runFlashcardRestart,
  selectNext,
  type AnswerMatch,
  type QueueItem,
  type RecallRating,
} from './logic';
import { createFlashcardAudioEventBridge, createFlashcardAudioSubscriptionSlot } from './audio-events';
import { usePracticeTime } from './usePracticeTime';
import {
  buildFlashcardDisclosure,
  createFlashcardMutationController,
  freezeFlashcardAttempt,
  shouldRecoverFlashcardSession,
  type FrozenFlashcardAttempt,
  type PendingFlashcardAttempt,
} from './session-controller';

type Card = { id: string; sessionId: string; targetWordId: string; type: 'target_to_native' | 'native_to_target' | 'cloze' | 'listening'; prompt: string; expectedAnswer: string; acceptedAnswers: string[]; translation: string; explanation?: string; sentence?: string; audioText?: string };
type Answer = { clientAttemptId: string; cardId: string; presentationNumber: number; userAnswer: string; matchResult: AnswerMatch; rating: RecallRating; forgot: boolean; usedSpeech: boolean; responseTimeMs: number };
type ActiveSession = { nativeLanguageCode?: NativeLanguageCode; sessionId: string; cards: Card[]; attempts: Answer[]; queue: QueueItem[]; currentItem: QueueItem | null; languageCode: string; languageName: string; adapted: boolean; effectsState?: string };
type DailyQueue = { dueCount: number; newCount: number; sessionCardCount: number; remainingCount: number; estimatedMinutes: number; difficultCount: number };
type Result = { score: number; uniqueCardCount: number; presentationCount: number; firstAttemptAccuracy: number; eventualRecallAccuracy: number; recoveredCards: number; averageResponseTimeMs: number; durationSeconds: number; difficultWords: number; achievementsUnlocked?: AchievementUnlock[] };
type Overview = { ok: true; activeSession: ActiveSession | null; dailyQueue: DailyQueue | null };
type PendingCompletion = { sessionId: string; clientCompletionId: string; answers: Answer[] };
type AttemptPayload = FrozenFlashcardAttempt & { sessionId: string; clientAttemptId: string; cardId: string; presentationNumber: number; forgot: boolean; difficulty?: 'hard' | 'easy' };
type RevealedAttempt = FrozenFlashcardAttempt & { match: AnswerMatch; forgot: boolean; hardDays?: number; easyDays?: number };

export function FlashcardsScreen({ visualPreview = false }: { visualPreview?: boolean } = {}) {
  const { t, locale, nativeLanguageCode: accountNativeLanguage } = useUiLanguage();
  const preview = __DEV__ && visualPreview;
  const previewCards: Card[] = preview ? Array.from({ length: 10 }, (_, i) => ({ id: `visual-${i}`, sessionId: '', targetWordId: '', type: 'native_to_target', prompt: 'filme', expectedAnswer: 'película', acceptedAnswers: [], translation: 'filme' })) : [];
  const previewQueue = preview ? createQueue(previewCards.slice(6)) : [];
  const scope = useLearningScope();
  const playbackRate = useScopedPlaybackRate(scope);
  const params = useLocalSearchParams<{ autoResume?: string }>();
  const autoResume = Array.isArray(params.autoResume) ? params.autoResume[0] : params.autoResume;
  const autoResumedRef = useRef(false);
  const client = useQueryClient();
  const overview = useQuery({ ...learningQueryOptions(scope, learningKeys.flashcards, ({ signal }) => apiRequest<Overview>('/api/practice/flashcards', { signal })) });
  const [criterion, setCriterion] = useState<'least_used' | 'oldest'>('least_used');
  const [count, setCount] = useState(10);
  const [sessionId, setSessionId] = useState('');
  const [cards, setCards] = useState<Card[]>(previewCards);
  const [queue, setQueue] = useState<QueueItem[]>(previewQueue);
  const [currentItem, setCurrentItem] = useState<QueueItem | null>(previewQueue[0] ?? null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [nativeLanguageCode, setNativeLanguageCode] = useState<NativeLanguageCode>('pt-BR');
  const [languageCode, setLanguageCode] = useState(preview ? 'es' : 'en');
  const [languageName, setLanguageName] = useState(preview ? t('language.es') : t('ml.review.studiedLanguage'));
  const [input, setInput] = useState(preview ? 'película' : '');
  const [revealed, setRevealed] = useState<RevealedAttempt | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const savePracticeTime = usePracticeTime(sessionId, Boolean(result));
  const [audioReplayCount, setAudioReplayCount] = useState(0);
  const [usedSlowAudio, setUsedSlowAudio] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [usedSpeech, setUsedSpeech] = useState(false);
  const [undoUntil, setUndoUntil] = useState(0);
  const [exitOpen, setExitOpen] = useState(false);
  const [combo, setCombo] = useState<ComboState>(preview ? { ...initialComboState(), streak: 2, maxStreak: 2 } : initialComboState());
  const attemptIds = useRef(createIdempotencySlot()).current;
  const completionIds = useRef(createIdempotencySlot()).current;
  const pendingCompletionRef = useRef<PendingCompletion | null>(null);
  const [mutations] = useState(() => createFlashcardMutationController<AttemptPayload>());
  const [audioSubscriptions] = useState(createFlashcardAudioSubscriptionSlot);
  const [audioEvents] = useState(() => createFlashcardAudioEventBridge({
    onReplayStarted: ({ slow }) => {
      setAudioReplayCount((value) => value + 1);
      if (slow) setUsedSlowAudio(true);
    },
    onAudioFailed: (audioError) => {
      setAudioFailed(true);
      setError(audioError || t('ml.review.audioUnavailable'));
    },
  }));
  const [mediaBoundary] = useState(() => createFlashcardMediaBoundary(async () => {
    audioEvents.cancel();
    audioSubscriptions.clear();
    interruptSynthesizedSpeech();
    await stopSpeechRecognition();
    await audioCoordinator.stop();
  }));
  const card = cards.find((item) => item.id === currentItem?.cardId);
  const disclosure = card ? buildFlashcardDisclosure(card, Boolean(revealed), audioFailed) : null;

  usePreventRemove(Boolean(card && currentItem), () => setExitOpen(true));

  useEffect(() => () => { void mediaBoundary.stopBeforeTransition().catch(() => undefined); }, [mediaBoundary]);
  useEffect(() => {
    if (!undoUntil) return;
    const timer = setTimeout(() => setUndoUntil(0), Math.max(0, undoUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [undoUntil]);

  const enterSession = useCallback((data: { nativeLanguageCode?: NativeLanguageCode; sessionId: string; cards: Card[]; languageCode: string; languageName: string; adapted?: boolean }, persisted?: { attempts: Answer[]; queue: QueueItem[]; currentItem: QueueItem | null }) => {
    const nextQueue = persisted?.queue ?? createQueue(data.cards);
    const nextAnswers = persisted?.attempts ?? [];
    const nextItem = persisted ? persisted.currentItem : selectNext(nextQueue, 0);
    setNativeLanguageCode(data.nativeLanguageCode ?? 'pt-BR');
    setSessionId(data.sessionId); setCards(data.cards); setLanguageCode(data.languageCode); setLanguageName(data.languageName);
    setAnswers(nextAnswers); setQueue(nextQueue); setCurrentItem(nextItem);
    if (!mutations.pendingAttempt()) attemptIds.clear();
    completionIds.clear();
    pendingCompletionRef.current = persisted && !nextItem && nextAnswers.length
      ? { sessionId: data.sessionId, clientCompletionId: completionIds.get(data.sessionId), answers: nextAnswers }
      : null;
    setInput(''); setRevealed(null); setResult(null); setStartedAt(timestamp()); setError(null); setAudioReplayCount(0); setUsedSlowAudio(false); setAudioFailed(false); setUsedSpeech(false); setUndoUntil(0); setExitOpen(false); setCombo(rebuildFlashcardCombo(nextAnswers));
  }, [attemptIds, completionIds, mutations]);

  const reconcilePendingAttempt = useCallback(async (withinLock = false) => {
    const pending = mutations.pendingAttempt() as PendingFlashcardAttempt<AttemptPayload> | null;
    if (!pending) return true;
    try {
      const send = (candidate: PendingFlashcardAttempt<AttemptPayload>) => apiRequest<{ ok: true; attempt: Answer }>('/api/practice/flashcards/attempt', {
        method: 'POST',
        body: JSON.stringify(candidate.payload),
      });
      const outcome = withinLock
        ? { started: true as const, value: await mutations.reconcilePendingAttemptWithinLock(send) }
        : await mutations.reconcilePendingAttempt(send);
      if (!outcome.started) return false;
      attemptIds.clear(pending.key);
      return true;
    } catch (requestError) {
      setError(message(requestError, locale));
      return false;
    }
  }, [attemptIds, locale, mutations]);

  useEffect(() => {
    const active = overview.data?.activeSession;
    if (!active || (autoResume !== '1' && !shouldRecoverFlashcardSession(active)) || autoResumedRef.current || sessionId) return;
    autoResumedRef.current = true;
    void reconcilePendingAttempt()
      .then(async (reconciled) => {
        if (!reconciled) return;
        const refreshed = await overview.refetch();
        const nextActive = refreshed.data?.activeSession ?? active;
        await mediaBoundary.stopBeforeTransition();
        enterSession(nextActive, { attempts: nextActive.attempts, queue: nextActive.queue, currentItem: nextActive.currentItem });
      })
      .catch((transitionError) => setError(message(transitionError, locale)));
  }, [autoResume, enterSession, mediaBoundary, overview, reconcilePendingAttempt, sessionId]);

  async function start(kind: 'daily' | 'custom' | 'difficult') {
    await mutations.runExclusive('start', async () => {
      const tapAt = performance.now();
      setBusy(true); setError(null);
      try {
        if (!await reconcilePendingAttempt(true)) return;
        const data = await apiRequest<{ ok: true; nativeLanguageCode?: NativeLanguageCode; sessionId: string; cards: Card[]; languageCode: string; languageName: string; adapted: boolean }>('/api/practice/flashcards', { method: 'POST', body: JSON.stringify(kind === 'custom' ? { queueKind: kind, criterion, count, vocabularyModel: 'surface-v1' } : { queueKind: kind, vocabularyModel: 'surface-v1' }), timeoutMs: 120_000,
          onMetrics: (metrics) => console.info('learning_latency', { type: 'flashcards', stage: 'start_response', ...metrics }) });
        await mediaBoundary.stopBeforeTransition();
        enterSession(data);
        console.info('learning_latency', { type: 'flashcards', stage: 'first_card', session_id: data.sessionId, card_count: data.cards.length, duration_ms: Math.round(performance.now() - tapAt) });
      } catch (requestError) {
        if (requestError instanceof ApiRequestError && requestError.message.includes('demorou demais')) {
          try {
            const active = (await overview.refetch()).data?.activeSession;
            if (active) {
              await mediaBoundary.stopBeforeTransition();
              enterSession(active, { attempts: active.attempts, queue: active.queue, currentItem: active.currentItem });
              return;
            }
          } catch { /* Keep the original timeout error when recovery is unavailable. */ }
        }
        setError(message(requestError, locale));
      }
      finally { setBusy(false); }
    });
  }

  async function resume() {
    if (!overview.data?.activeSession) return;
    try {
      if (!await reconcilePendingAttempt()) return;
      const refreshed = await overview.refetch();
      const active = refreshed.data?.activeSession;
      if (!active) return;
      await mediaBoundary.stopBeforeTransition();
      enterSession(active, { attempts: active.attempts, queue: active.queue, currentItem: active.currentItem });
    } catch (transitionError) {
      setError(message(transitionError, locale));
    }
  }

  async function reveal(forgot = false) {
    if (!card || !currentItem || busy || (!forgot && !input.trim())) return;
    const userAnswer = forgot ? '' : input.trim();
    const responseTimeMs = Math.max(0, timestamp() - startedAt);
    const attemptSnapshot = freezeFlashcardAttempt({ userAnswer, usedSpeech, responseTimeMs, audioReplayCount, usedSlowAudio, audioFailed });
    const localMatch = forgot ? 'incorrect' : compareCardAnswer(userAnswer, card.expectedAnswer, card.acceptedAnswers);
    setBusy(true); setError(null);
    try {
      await mediaBoundary.stopBeforeTransition();
      const data = await apiRequest<{ ok: true; match: AnswerMatch; hardDays: number; easyDays: number }>('/api/practice/flashcards/preview', { method: 'POST', body: JSON.stringify({ sessionId, cardId: card.id, presentationNumber: currentItem.presentationNumber, userAnswer, forgot, responseTimeMs }) });
      const match = data.match ?? localMatch;
      setRevealed({ ...attemptSnapshot, match, forgot, hardDays: data.hardDays, easyDays: data.easyDays });
      registerCombo(match, forgot);
    } catch {
      setRevealed({ ...attemptSnapshot, match: localMatch, forgot });
      registerCombo(localMatch, forgot);
    } finally { setBusy(false); }
  }

  async function grade(difficulty: 'hard' | 'easy' | null) {
    if (!card || !currentItem || !revealed || busy) return;
    await mutations.runExclusive('grade', async () => {
      setBusy(true); setError(null);
      try {
        await mediaBoundary.stopBeforeTransition();
        if (pendingCompletionRef.current?.sessionId === sessionId) {
          await submitCompletion(pendingCompletionRef.current);
          return;
        }
        const attemptKey = `${sessionId}:${card.id}:${currentItem.presentationNumber}`;
        const payload: AttemptPayload = {
          sessionId,
          clientAttemptId: attemptIds.get(attemptKey),
          cardId: card.id,
          presentationNumber: currentItem.presentationNumber,
          userAnswer: revealed.forgot ? '' : revealed.userAnswer,
          ...(difficulty ? { difficulty } : {}),
          forgot: revealed.forgot,
          usedSpeech: revealed.usedSpeech,
          responseTimeMs: revealed.responseTimeMs,
          audioReplayCount: revealed.audioReplayCount,
          usedSlowAudio: revealed.usedSlowAudio,
          audioFailed: revealed.audioFailed,
        };
        mutations.rememberPendingAttempt({ key: attemptKey, clientAttemptId: payload.clientAttemptId, payload });
        const data = await apiRequest<{ ok: true; attempt: Answer }>('/api/practice/flashcards/attempt', { method: 'POST', body: JSON.stringify(payload) });
        mutations.clearPendingAttempt(attemptKey);
        attemptIds.clear(attemptKey);
        const nextAnswers = [...answers, data.attempt];
        const nextQueue = advanceQueue(queue, currentItem, data.attempt.rating, nextAnswers.length);
        const nextItem = selectNext(nextQueue, nextAnswers.length);
        if (scope) void invalidateLearning(client, scope, ['flashcards', 'queue', 'home']).catch(() => undefined);
        if (nextItem) {
          setAnswers(nextAnswers); setQueue(nextQueue); setCurrentItem(nextItem); resetAttempt(); setUndoUntil(timestamp() + 5000);
        } else {
          const pending = { sessionId, clientCompletionId: completionIds.get(sessionId), answers: nextAnswers };
          pendingCompletionRef.current = pending;
          setAnswers(nextAnswers);
          await submitCompletion(pending);
        }
      } catch (requestError) {
        setUndoUntil(0);
        setError(message(requestError, locale));
      } finally { setBusy(false); }
    });
  }

  const submitCompletion = useCallback(async (pending: PendingCompletion) => {
    await mutations.runCompletion(async () => {
      await savePracticeTime();
      const startedAt = performance.now();
      const completed = await apiRequest<{ ok: true } & Result>('/api/practice/flashcards/complete', { method: 'POST', body: JSON.stringify(pending),
        onMetrics: (metrics) => console.info('learning_latency', { type: 'flashcards', stage: 'complete_response', session_id: pending.sessionId, ...metrics }) });
      completionIds.clear(pending.sessionId);
      pendingCompletionRef.current = null;
      setResult(completed); setCurrentItem(null); void playFeedback('complete');
      console.info('learning_latency', { type: 'flashcards', stage: 'result', session_id: pending.sessionId, duration_ms: Math.round(performance.now() - startedAt) });
      if (scope) void invalidateTrainingOutcome(client, scope, { wordIds: [...new Set(cards.map((item) => item.targetWordId).filter(Boolean))] }).catch(() => undefined);
    });
  }, [cards, client, completionIds, mutations, scope, savePracticeTime]);

  useEffect(() => {
    const pending = pendingCompletionRef.current;
    if (!pending || currentItem || result || busy) return;
    void submitCompletion(pending).catch((completionError) => setError(message(completionError, locale)));
  }, [busy, currentItem, locale, result, sessionId, submitCompletion]);

  async function playAudio(rate = playbackRate) {
    const audioText = card?.audioText ?? card?.sentence ?? card?.prompt;
    if (!audioText || !card || !currentItem || !scope) return;
    const audioGeneration = mediaBoundary.current();
    const ownerId = `flashcards:${scope?.userId}:${scope?.profileId}:${sessionId}:${card.id}:${currentItem.presentationNumber}:${audioSubscriptions.nextRequestId()}`;
    const token = audioEvents.request({ ownerId, generation: audioGeneration, slow: rate < 1 });
    const unsubscribe = audioCoordinator.subscribeForOwner(ownerId, (state) => {
      if (mediaBoundary.isCurrent(audioGeneration)) audioEvents.observe(token, state);
    });
    audioSubscriptions.replace(unsubscribe);
    setBusy(true); setError(null);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error(t('ml.common.sessionExpiredShort'));
      const played = await playReviewSpeech({
        text: audioText,
        languageCode,
        scope,
        accessToken: session.access_token,
        rate,
        ownerId,
      });
      if (!played) {
        audioSubscriptions.clear(unsubscribe);
        audioEvents.cancel();
      }
    } catch (requestError) {
      if (mediaBoundary.isCurrent(audioGeneration)) { setAudioFailed(true); setError(message(requestError, locale)); }
    } finally {
      if (mediaBoundary.isCurrent(audioGeneration)) setBusy(false);
    }
  }

  function resetAttempt() {
    setInput(''); setRevealed(null); setStartedAt(timestamp()); setAudioReplayCount(0); setUsedSlowAudio(false); setAudioFailed(false); setUsedSpeech(false);
  }

  function registerCombo(match: AnswerMatch, forgot: boolean) {
    const next = comboAfterAnswer(combo, !forgot && isCorrectEnough(match));
    setCombo(next);
    void playFeedback(!forgot && isCorrectEnough(match) ? feedbackForCombo(next.streak) : 'wrong');
  }

  async function undoLast() {
    if (!sessionId || !answers.length || !undoUntil || busy || !mutations.canUndo()) return;
    await mutations.runExclusive('undo', async () => {
      setBusy(true); setError(null);
      try {
        await mediaBoundary.stopBeforeTransition();
        await apiRequest(`/api/practice/flashcards/${encodeURIComponent(sessionId)}/undo`, { method: 'POST' });
        const remaining = answers.slice(0, -1);
        const rebuilt = rebuildQueue(cards, remaining);
        const recomputed = rebuildFlashcardCombo(remaining);
        setAnswers(remaining); setQueue(rebuilt.queue); setCurrentItem(rebuilt.currentItem); setCombo(recomputed); setUndoUntil(0); resetAttempt();
        if (scope) void invalidateLearning(client, scope, ['flashcards', 'queue', 'home']).catch(() => undefined);
      } catch (requestError) { setError(message(requestError, locale)); }
      finally { setBusy(false); }
    });
  }

  async function abandonSession(targetSessionId: string) {
    const locked = await mutations.runExclusive('abandon', async () => {
      setBusy(true); setError(null);
      const affectedWordIds = [...new Set((sessionId === targetSessionId ? cards : overview.data?.activeSession?.cards ?? []).map((item) => item.targetWordId).filter(Boolean))];
      const outcome = await runFlashcardAbandon({
        stopMedia: () => mediaBoundary.stopBeforeTransition(),
        abandonRequest: () => apiRequest(`/api/practice/flashcards/${encodeURIComponent(targetSessionId)}/abandon`, { method: 'POST' }),
        onAbandoned: () => {
          mutations.clearPendingAttempt(); attemptIds.clear(); completionIds.clear(); pendingCompletionRef.current = null;
          if (scope) client.setQueryData<Overview>(learningKeys.flashcards(scope), (snapshot) => {
            if (!snapshot) return snapshot;
            return removeAbandonedFlashcardSession(snapshot, targetSessionId);
          });
          setSessionId(''); setCards([]); setQueue([]); setCurrentItem(null); setAnswers([]); setResult(null); setUndoUntil(0); setExitOpen(false); resetAttempt();
        },
      });
      if (!outcome.ok) setError(message(outcome.error, locale));
      else if (scope) await invalidateTrainingOutcome(client, scope, { wordIds: affectedWordIds }).catch(() => undefined);
      setBusy(false);
      return outcome;
    });
    return locked.started ? locked.value : { ok: false as const, error: new Error(t('ml.review.busyAction')) };
  }

  async function restartSession(targetSessionId: string) {
    await runFlashcardRestart(() => abandonSession(targetSessionId), () => start('daily'));
  }

  async function retrain(mode: 'wrong' | 'difficult') {
    await mutations.runExclusive('retrain', async () => {
      setBusy(true); setError(null);
      try {
        const data = await apiRequest<{ ok: true; nativeLanguageCode?: NativeLanguageCode; sessionId: string; cards: Card[]; languageCode: string; languageName: string; adapted: boolean }>('/api/practice/flashcards/retrain', { method: 'POST', body: JSON.stringify({ sourceSessionId: sessionId, mode, vocabularyModel: 'surface-v1' }), timeoutMs: 120_000 });
        await mediaBoundary.stopBeforeTransition();
        enterSession(data);
      } catch (requestError) { setError(message(requestError, locale)); }
      finally { setBusy(false); }
    });
  }

  async function practiceWordsInConversation() {
    const huntWordIds = [...new Set(cards.map((item) => item.targetWordId).filter(Boolean))];
    setBusy(true); setError(null);
    try {
      const data = await apiRequest<{ ok: true; conversation: { id: string } }>('/api/conversations/start', { method: 'POST', body: JSON.stringify({ vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1', title: t('ml.review.practiceConversationTitle'), mode: 'review_words', source: 'flashcards', interactionMode: 'conversation', targetUserMessageCount: 0, huntWordIds }) });
      await mediaBoundary.stopBeforeTransition();
      router.replace({ pathname: '/chat', params: { conversationId: data.conversation.id } });
    } catch (requestError) { setError(message(requestError, locale)); }
    finally { setBusy(false); }
  }

  async function returnToIntro() {
    setBusy(true); setError(null);
    try {
      await mediaBoundary.stopBeforeTransition();
      setResult(null); setCards([]); setCurrentItem(null);
      await overview.refetch();
    } catch (transitionError) {
      setError(message(transitionError, locale));
    } finally {
      setBusy(false);
    }
  }

  const completedCards = Math.max(0, cards.length - new Set(queue.map((item) => item.cardId)).size);

  const displayLanguageName = isTargetLanguageCode(languageCode) ? t(`language.${languageCode}`) : languageName;
  if (card && currentItem) return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
      <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel={t("common.back")} onPress={() => setExitOpen(true)} style={{ width: 48, height: 48, justifyContent: 'center' }}><TalkitoIcon name="chevron-left" size={40} /></Pressable><View style={styles.headerCopy}><Text style={styles.headerTitle}>{t("review.wordsTitle")}</Text></View><View style={{ width: 48 }} /></View>
        <View style={styles.reviewProgressRow}><Text style={styles.practiceProgress}>{t('review.wordsProgress', { done: String(completedCards), total: String(cards.length) })}</Text>{combo.streak >= 2 ? <View style={styles.counter}><TalkitoIcon name="streak-flame" size={30} /><Text style={styles.streakLabel}>{t('review.streakCount', { count: combo.streak })}</Text></View> : null}</View>
        <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.min(100, (completedCards / Math.max(1, cards.length)) * 100)}%` }]} /></View>
        <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.training} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
          {accountNativeLanguage !== nativeLanguageCode ? <Text style={styles.direction}>{t("practice.originalLanguage", { language: t(`language.${nativeLanguageCode}`) })}</Text> : null}
          <View style={[styles.recallCard, combo.onFire && styles.recallCardOnFire]}>
            <Text style={styles.kind}>{card.type === 'native_to_target' ? t('review.howSay', { language: displayLanguageName }) : card.type === 'target_to_native' ? t('review.whatMeans', { language: t(`language.${nativeLanguageCode}`) }) : cardTypeLabel(card.type, displayLanguageName, t(`language.${nativeLanguageCode}`), locale)}</Text>
            {card.type === 'listening' ? <View style={styles.listeningControls}><Pressable disabled={busy} onPress={() => void playAudio()} style={styles.listenButton}><TalkitoIcon name="volume" size={24} /><Text style={styles.listenText}>{t("review.listen")}</Text></Pressable><Pressable disabled={busy} onPress={() => void playAudio(0.75)} style={styles.slowButton}><Text style={styles.listenText}>{t("review.listen075")}</Text></Pressable></View> : <>{disclosure?.prompt ? <Text style={[styles.prompt, card.type === 'cloze' && styles.promptSentence]}>{disclosure.prompt}</Text> : null}{card.type !== 'native_to_target' ? <View style={styles.inlineAudio}><Pressable accessibilityLabel={t("review.listenWord")} disabled={busy} onPress={() => void playAudio()} style={styles.audioControl}><TalkitoIcon name="volume" size={22} /><Text style={styles.audioLink}>{t("review.listen")}</Text></Pressable><Pressable disabled={busy} onPress={() => void playAudio(0.75)}><Text style={styles.audioLink}>{t('ml.review.slowRate')}</Text></Pressable></View> : null}</>}
            {!revealed && disclosure?.sentence ? <Text style={styles.sentence}>{disclosure.sentence}</Text> : null}
            {disclosure?.fallbackText ? <Text style={styles.audioFallback}>{disclosure.fallbackText}</Text> : null}
            <Text style={styles.direction}>{cardTypeLabel(card.type, displayLanguageName, t(`language.${nativeLanguageCode}`), locale)}</Text>
          {!revealed ? <><View style={styles.answerArea}><Text style={styles.answerLabel}>{t("review.yourAnswer")}</Text><SpeechInput disabled={busy} locale={flashcardAnswerLocale(card.type, languageCode, nativeLanguageCode)} maxLength={FLASHCARD_ANSWER_MAX_LENGTH} onChangeText={(value) => setInput(value.slice(0, FLASHCARD_ANSWER_MAX_LENGTH))} onSpeechUsed={() => setUsedSpeech(true)} value={input} variant="review" placeholder={t("review.typeOrSpeak")} />{usedSpeech ? <Text style={styles.speechStatus}>{t("review.dictationReady")}</Text> : null}</View></> : <View style={styles.reveal}>
            <Text style={[styles.match, isCorrectEnough(revealed.match) ? styles.correct : styles.wrong]}>{matchLabel(revealed.match, revealed.forgot, locale)}</Text>
            <Text style={styles.revealLabel}>{t("review.expected")}</Text><Text style={styles.expected}>{disclosure?.expectedAnswer}</Text>
            {disclosure?.sentence ? <Text style={styles.sentence}>{disclosure.sentence}</Text> : null}
            {card.explanation ? <Text style={styles.explanation}>{card.explanation}</Text> : null}
            {isFlashcardAutoForgot(revealed) ? <ActionButton disabled={busy} label={t("review.continue")} onPress={() => void grade(null)} section="words" style={styles.flex1} /> : <View style={styles.actions}><ActionButton disabled={busy} label={revealed.hardDays ? t('ml.review.hardDays', { days: String(revealed.hardDays) }) : t("review.hard")} onPress={() => void grade('hard')} section="words" style={styles.flex1} variant="outline" /><ActionButton disabled={busy} label={revealed.easyDays ? t('ml.review.easyDays', { days: String(revealed.easyDays) }) : t("review.easy")} onPress={() => void grade('easy')} section="words" style={styles.flex1} /></View>}
          </View>}
          </View>
          {!revealed ? <View style={styles.actions}><Pressable accessibilityRole="button" accessibilityLabel={t("review.forgot")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void reveal(true)} style={[styles.reviewButton, styles.secondaryReviewAction, busy && styles.reviewButtonDisabled]}><Text style={styles.reviewSecondaryLabel}>{t("review.forgot")}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={busy ? t("review.checking") : t("review.answer")} accessibilityState={{ disabled: busy || !input.trim(), busy }} disabled={busy || !input.trim()} onPress={() => void reveal()} style={[styles.reviewButton, styles.primaryReviewAction, (busy || !input.trim()) && styles.reviewButtonDisabled]}>{busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.reviewPrimaryLabel}>{t("review.answer")}</Text>}</Pressable></View> : null}
          {error ? <ErrorText text={error} /> : null}
          {undoUntil ? <View style={styles.undoBar}><Text style={styles.meta}>{t("review.savedRating")}</Text><Pressable disabled={busy} onPress={() => void undoLast()}><Text style={styles.undoText}>{t("review.undo")}</Text></Pressable></View> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <ConfirmDialog busy={busy} cancelLabel={t("review.keepTraining")} confirmLabel={t("review.abandon")} description={t("review.savedExit")} errorMessage={error ?? undefined} onCancel={() => setExitOpen(false)} onConfirm={() => void abandonSession(sessionId)} section="words" title={t("review.exitQuestion")} visible={exitOpen} />
    </SafeAreaView>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} refreshControl={undefined}>
        <View><Text style={styles.title}>{t("review.wordsTitle")}</Text><Text style={styles.subtitle}>{t("review.recallShort")}</Text></View>
        {result ? <View style={styles.result}><TalkitoIcon name="trophy" size={104} /><Text style={styles.resultTitle}>{t("review.completedTitle")}</Text><Text style={styles.score}>{result.score}</Text><Text style={styles.meta}>{t('ml.review.resultMeta', { cards: String(result.uniqueCardCount), presentations: String(result.presentationCount) })}</Text><View style={styles.resultGrid}><ResultMetric label={t("review.firstAttempt")} value={`${result.firstAttemptAccuracy}%`} /><ResultMetric label={t("review.finalRecovery")} value={`${result.eventualRecallAccuracy}%`} /><ResultMetric label={t("review.bestCombo")} value={`${combo.maxStreak}x`} /><ResultMetric label={t("review.averageTime")} value={formatDuration(result.averageResponseTimeMs / 1000, locale)} /></View><Text style={styles.resultPrompt}>{t("review.practiceAgain")}</Text><View style={styles.actions}><ActionButton disabled={busy} label={t("review.wrongOnly")} onPress={() => void retrain('wrong')} section="words" style={styles.flex1} variant="outline" /><ActionButton disabled={busy} label={t("review.difficultOnly")} onPress={() => void retrain('difficult')} section="words" style={styles.flex1} variant="outline" /></View><ActionButton disabled={busy} fullWidth label={t("review.newPractice")} onPress={() => void returnToIntro()} section="words" /><ActionButton disabled={busy} fullWidth icon={<TalkitoIcon name="speech-bubble" size={28} />} label={t("review.wordsConversation")} onPress={() => void practiceWordsInConversation()} section="chat" /></View> : null}
        {!scope || overview.isLoading ? <ActivityIndicator color={colors.words} /> : null}
        {overview.data?.activeSession && !result ? <View style={styles.resume}><Text style={styles.sectionTitle}>{t("review.inProgress")}</Text><Text style={styles.meta}>{t('ml.review.presentationsDone', { count: overview.data.activeSession.attempts.length })}</Text><ActionButton disabled={busy} fullWidth label={t("review.resume")} onPress={resume} section="words" /><ActionButton disabled={busy} fullWidth label={t("review.restart")} onPress={() => void restartSession(overview.data!.activeSession!.sessionId)} section="words" variant="outline" /><Pressable disabled={busy} onPress={() => void abandonSession(overview.data!.activeSession!.sessionId)} style={styles.abandonButton}><Text style={styles.abandonText}>{t("review.abandonShort")}</Text></Pressable></View> : null}
        {overview.data?.dailyQueue ? <View style={styles.sectionCard}><Text style={styles.sectionTitle}>{t("review.todayQueue")}</Text><Text style={styles.meta}>{t('ml.review.dailyQueue', { due: String(overview.data.dailyQueue.dueCount), new: String(overview.data.dailyQueue.newCount), session: String(overview.data.dailyQueue.sessionCardCount), minutes: String(overview.data.dailyQueue.estimatedMinutes) })}{overview.data.dailyQueue.remainingCount > 0 ? t('ml.review.remaining', { count: overview.data.dailyQueue.remainingCount }) : ''}</Text><ActionButton busy={busy} busyLabel={t("review.buildingShort")} disabled={busy || overview.data.dailyQueue.sessionCardCount === 0} fullWidth label={t("review.startToday")} onPress={() => void start('daily')} section="words" />{overview.data.dailyQueue.difficultCount > 0 ? <ActionButton disabled={busy} fullWidth label={t('ml.review.difficultOnly', { count: overview.data.dailyQueue.difficultCount })} onPress={() => void start('difficult')} section="words" variant="outline" /> : null}</View> : null}
        <View style={styles.sectionCard}><Text style={styles.sectionTitle}>{t("review.personalized")}</Text><View style={styles.choiceRow}><Pressable onPress={() => setCriterion('least_used')} style={[styles.choice, criterion === 'least_used' && styles.activeChoice]}><Text style={styles.choiceTitle}>{t("review.leastUsed")}</Text></Pressable><Pressable onPress={() => setCriterion('oldest')} style={[styles.choice, criterion === 'oldest' && styles.activeChoice]}><Text style={styles.choiceTitle}>{t("review.oldest")}</Text></Pressable></View><Text style={styles.sectionTitle}>{t('ml.review.wordCount', { count })}</Text><View style={styles.countRow}>{[5, 10, 15, 20].map((value) => <Pressable key={value} onPress={() => setCount(value)} style={[styles.countChoice, count === value && styles.activeChoice]}><Text style={styles.choiceTitle}>{value}</Text></Pressable>)}</View><ActionButton busy={busy} busyLabel={t("review.buildingShort")} disabled={busy} fullWidth label={t("review.build")} onPress={() => void start('custom')} section="words" /></View>
        {overview.error ? <ErrorText text={overview.error.message} /> : null}{error ? <ErrorText text={error} /> : null}
      </ScrollView>
      <AppBottomNav active="words" />
      <AchievementToast key={result ? `flashcards:${sessionId}:${result.presentationCount}` : 'flashcards:none'} achievements={result?.achievementsUnlocked ?? []} onPresented={acknowledgeTransientAchievement} scopeKey={scope ? `${scope.userId}:${scope.profileId}` : undefined} />
    </SafeAreaView>
  );
}

function timestamp() { return Date.now(); }
function message(error: unknown, locale: InterfaceLocale) { return error instanceof Error ? error.message : translateUi(locale, 'ml.common.actionFailed'); }
function isCorrectEnough(match: AnswerMatch) { return match === 'exact' || match === 'acceptable' || match === 'minor_error'; }
function matchLabel(match: AnswerMatch, forgot: boolean, locale: InterfaceLocale) { if (forgot) return translateUi(locale, "review.repeatOkay"); if (match === 'exact') return translateUi(locale, "review.exactExclaim"); if (match === 'acceptable') return translateUi(locale, "review.acceptedExclaim"); if (match === 'minor_error') return translateUi(locale, "review.almost"); return translateUi(locale, "review.checkAnswer"); }
function cardTypeLabel(type: Card['type'], language: string, native: string, locale: InterfaceLocale) { if (type === 'native_to_target') return `${native} → ${language}`; if (type === 'cloze') return translateUi(locale, "review.completeSentence"); if (type === 'listening') return translateUi(locale, "review.listenAnswer"); return `${language} → ${native}`; }
function formatDuration(seconds: number, locale: InterfaceLocale) { return seconds < 60 ? translateUi(locale, 'ml.review.durationSeconds', { seconds: String(Math.max(0, Math.round(seconds))) }) : translateUi(locale, 'ml.review.durationMinutes', { minutes: String(Math.floor(seconds / 60)), seconds: String(Math.round(seconds % 60)) }); }
function ResultMetric({ label, value }: { label: string; value: string }) { return <View style={styles.resultMetric}><Text style={styles.resultMetricValue}>{value}</Text><Text style={styles.resultMetricLabel}>{label}</Text></View>; }
function ErrorText({ text }: { text: string }) { return <Text style={styles.error}>{text}</Text>; }

const styles = StyleSheet.create({
  reviewProgressRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 1, gap: 12 }, streakLabel: { color: colors.wordsText, fontSize: 13, fontWeight: '900' }, practiceProgress: { flex: 1, color: colors.muted, fontSize: 15, lineHeight: 22 }, direction: { color: colors.muted, textAlign: 'center', fontSize: 16, lineHeight: 22 }, reviewButton: { minHeight: 54, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, reviewButtonDisabled: { opacity: 0.5 }, reviewSecondaryLabel: { color: colors.wordsText, fontSize: 17, fontWeight: '900' }, reviewPrimaryLabel: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' }, secondaryReviewAction: { flex: 0.85, borderWidth: 1.5, borderColor: '#C8A4FF', backgroundColor: '#F7F2FF', minHeight: 54 }, primaryReviewAction: { backgroundColor: colors.words, flex: 1.15, borderBottomWidth: 0, minHeight: 54 },
  safe: { flex: 1, backgroundColor: colors.background }, flex: { flex: 1 }, content: { padding: 22, paddingBottom: 30, gap: 20 }, title: { color: colors.text, fontSize: 28, fontWeight: '900' }, subtitle: { color: colors.muted, fontSize: 16, marginTop: 3 }, header: { minHeight: 74, paddingTop: 22, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, backgroundColor: colors.background }, headerCopy: { flex: 1, alignItems: 'center' }, headerTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, counter: { minWidth: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }, counterText: { color: colors.wordsText, fontSize: 15, fontWeight: '900', textAlign: 'right' }, progressTrack: { height: 12, marginHorizontal: 18, marginTop: 9, borderRadius: 8, overflow: 'hidden', backgroundColor: '#EEE5F8' }, progressFill: { height: '100%', borderRadius: 8, backgroundColor: '#9A6AEE' }, training: { paddingHorizontal: 16, paddingTop: 36, paddingBottom: 40, gap: 36 }, kind: { color: colors.wordsText, fontSize: 17, lineHeight: 24, fontWeight: '900', textAlign: 'center' }, recallCard: { padding: 20, paddingTop: 40, paddingBottom: 12, gap: 14, shadowColor: colors.wordsSoft, shadowOffset: { width: 4, height: 8 }, shadowOpacity: 1, shadowRadius: 0, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 2, borderColor: '#D5B8FF' }, recallCardOnFire: { borderColor: colors.sun, backgroundColor: colors.sunSoft }, promptSentence: { fontSize: 26, lineHeight: 36 }, prompt: { color: colors.text, fontSize: 54, lineHeight: 68, textAlign: 'center', fontWeight: '900' }, sentence: { color: colors.muted, fontSize: 16, textAlign: 'center', lineHeight: 23 }, listeningControls: { alignItems: 'center', gap: 10 }, listenButton: { width: 110, height: 110, alignItems: 'center', justifyContent: 'center', borderRadius: 55, backgroundColor: colors.wordsSoft }, slowButton: { minHeight: 42, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, borderWidth: 1, borderColor: colors.words }, inlineAudio: { flexDirection: 'row', gap: 18, alignSelf: 'center', alignItems: 'center' }, audioControl: { flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 44 }, audioLink: { color: colors.wordsText, fontWeight: '900' }, audioFallback: { color: colors.danger, textAlign: 'center', fontWeight: '700' }, listenText: { color: colors.wordsText, fontWeight: '900' }, answerArea: { gap: 14, paddingTop: 38, marginTop: 16, borderTopWidth: 1, borderTopColor: colors.wordsSoft }, answerLabel: { color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '900' }, speechStatus: { color: colors.muted, fontSize: 13, fontWeight: '700' }, actions: { flexDirection: 'row', gap: 10, alignSelf: 'stretch' }, flex1: { flex: 1 }, reveal: { gap: 12, padding: 18, borderRadius: radii.large, backgroundColor: colors.wordsSoft, borderWidth: 2, borderColor: '#D5B8FF' }, match: { fontSize: 20, fontWeight: '900' }, correct: { color: colors.brandText }, wrong: { color: colors.danger }, revealLabel: { color: colors.muted, fontSize: 12, fontWeight: '800' }, expected: { color: colors.text, fontSize: 23, fontWeight: '900' }, explanation: { color: colors.muted, lineHeight: 21 }, undoBar: { minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: radii.medium, backgroundColor: colors.brandSoft }, undoText: { color: colors.brandText, fontWeight: '900' }, result: { padding: 22, gap: 12, alignItems: 'center', borderRadius: radii.large, backgroundColor: colors.sunSoft, borderWidth: 2, borderColor: colors.sunLine }, resultTitle: { color: colors.text, fontSize: 21, fontWeight: '900' }, score: { color: colors.sunText, fontSize: 48, fontWeight: '900' }, resultGrid: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, resultMetric: { width: '48%', minHeight: 70, padding: 9, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, backgroundColor: colors.surface }, resultMetricValue: { color: colors.text, fontSize: 19, fontWeight: '900' }, resultMetricLabel: { color: colors.muted, fontSize: 12, textAlign: 'center' }, resultPrompt: { color: colors.text, fontWeight: '900', alignSelf: 'flex-start' }, meta: { color: colors.muted, lineHeight: 20, textAlign: 'center' }, resume: { padding: 18, gap: 12, borderRadius: radii.large, backgroundColor: colors.brandSoft, borderWidth: 2, borderColor: colors.brand }, abandonButton: { minHeight: 46, alignItems: 'center', justifyContent: 'center' }, abandonText: { color: colors.danger, fontWeight: '900' }, sectionCard: { padding: 18, gap: 14, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '900' }, choiceRow: { flexDirection: 'row', gap: 8 }, choice: { flex: 1, minHeight: 58, padding: 10, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, borderWidth: 2, borderColor: colors.line }, activeChoice: { backgroundColor: colors.wordsSoft, borderColor: colors.words }, choiceTitle: { color: colors.text, fontWeight: '900', textAlign: 'center' }, countRow: { flexDirection: 'row', gap: 7 }, countChoice: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, borderWidth: 2, borderColor: colors.line }, error: { padding: 13, color: colors.danger, fontWeight: '700', backgroundColor: colors.dangerSoft, borderRadius: radii.small },
});
