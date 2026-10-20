import { useUiLanguage } from '@/i18n/LanguageProvider';
import { ReportAiResponse } from './ReportAiResponse';
import { KeyboardViewport } from '@/components/KeyboardViewport';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, FlatList, StyleSheet, View, type ViewToken } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { router, useLocalSearchParams } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { invalidateConversationOutcome, invalidateLearning } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { MessageAudioSessionProvider } from '@/audio/MessageAudioSessionProvider';
import { useAutoplay } from '@/audio/use-autoplay';
import { audioCoordinator } from '@/audio/AudioCoordinator';
import { pauseActiveSegmentedSpeech, stopAllSegmentedSpeech } from '@/audio/SegmentedSpeechPlayer';
import { speechGenerationCoordinator } from '@/audio/speech-generation';
import { NativeMessageAudioPlayer } from '@/components/NativeMessageAudioPlayer';
import { ChatCorrection } from './ChatCorrection';
import { ActiveChatAudio } from '@/components/ActiveChatAudio';
import { IconButton } from '@/components/IconButton';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { Mascot } from '@/components/Mascot';
import { ChatLoadingPulse } from '@/components/LoadingArtwork';
import { LoadingState } from '@/components/LoadingState';
import { ConversationStartScreen } from './ConversationStartScreen';
import { ChatExitDialog } from '@/features/chat/ChatExitDialog';
import { ChangeTopicModal, TopicChange } from '@/features/chat/ChangeTopicModal';
import { hiddenTranscriptLabel, resolveChatPreferences } from '@/features/chat/ChatPreferences';
import { detectHuntWords, HuntWord, normalizeChatMessage, parseHuntWords, PendingChatRequest, resolvePendingChatRequest } from '@/features/chat/contract';
import { formatConversationTime } from '@/features/chat/conversation-clock';
import { MessageActions } from '@/features/chat/MessageActions';
import { clearPendingChatMessage, loadPendingChatMessage, savePendingChatMessage } from '@/features/chat/pending-message';
import { SelectableMessage } from '@/features/chat/SelectableMessage';
import { TeacherPanel, type TeacherPanelHandle } from '@/features/chat/TeacherPanel';
import { runTerminalCleanup } from '@/features/chat/terminal-cleanup';
import { handleChatAppState, isActiveChatStatus, useChatExit, type ChatDestination } from '@/features/chat/useChatExit';
import { useConversationClock } from '@/features/chat/useConversationClock';
import type { AchievementUnlock } from '@/features/gamification/AchievementToast';
import { storePendingAchievements } from '@/features/gamification/achievements';
import { playFeedback } from '@/features/gamification/feedback';
import { SpeechInput, stopSpeechRecognition } from '@/speech/SpeechInput';
import { colors, onSolid, radii } from '@/theme/tokens';

type RecordOf<T> = { id: string; fields: T };
type Message = RecordOf<{ role: 'user' | 'assistant' | 'system'; text: string; language_detected: string; channel?: string; created_at: string }>;
type Correction = RecordOf<{ message_id: string; original_text: string; corrected_text: string; explanation: string }>;
type Conversation = RecordOf<{ native_language_code?: import("@talkito/contracts").NativeLanguageCode; target_language_code?: string; content_contract_version?: number; status: string; started_at: string; target_user_message_count?: number; interaction_mode?: 'conversation' | 'simulation'; hunt_words?: HuntWord[] | string }>;
type ChatContext = {
  conversation: Conversation;
  topicTitle: string;
  messages: Message[];
  corrections: Correction[];
  profile?: RecordOf<{ language_code: string; transcript_enabled: boolean; audio_enabled: boolean }> | null;
};
type ChatPayload = { ok: true; vocabularyPolicy?: 'word-count-new-only-v1' | 'legacy'; context: ChatContext | null };
type SendPayload = { ok: true; userMessage: Message; assistantMessage: Message; corrections?: Correction[]; huntWordsFound?: HuntWord[] };
type TerminalPayload = { ok: true; conversation?: Conversation; redirectTo?: string; achievementsUnlocked?: AchievementUnlock[] };
type PersistedAchievement = AchievementUnlock & { unlockedAt?: string | null };
type AchievementsPayload = { ok: true; achievements: PersistedAchievement[] };

export function ChatScreen() {
  const { t, locale, nativeLanguageCode } = useUiLanguage();
  const scope = useLearningScope();
  const autoplay = useAutoplay(scope);
  const [autoPlayId, setAutoPlayId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ conversationId?: string }>();
  const conversationId = Array.isArray(params.conversationId) ? params.conversationId[0] : params.conversationId;
  const query = useQuery({
    ...learningQueryOptions(scope, (activeScope) => learningKeys.chat(activeScope, conversationId ?? 'current'), ({ signal }) => apiRequest<ChatPayload>(`/api/mobile/chat${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`, { signal })),
  });
  const [localMessages, setLocalMessages] = useState<Message[] | null>(null);
  const [localCorrections, setLocalCorrections] = useState<Correction[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [failedText, setFailedText] = useState<string | null>(null);
  const [newReply, setNewReply] = useState(false);
  const [teacherReady, setTeacherReady] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [missionExpanded, setMissionExpanded] = useState(true);
  const nearBottom = useRef(true);
  const [visibleMessageIds, setVisibleMessageIds] = useState<Set<string>>(new Set());
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken<Message>[] }) => setVisibleMessageIds(new Set(viewableItems.map((item) => item.item.id))), []);
  const [error, setError] = useState<string | null>(null);
  const [teacherOpen, setTeacherOpen] = useState(false);
  const [teacherBusy, setTeacherBusy] = useState(false);
  const [topicDialogOpen, setTopicDialogOpen] = useState(false);
  const [topicMarkers, setTopicMarkers] = useState<Record<string, string>>({});
  const [activeTopicTitle, setActiveTopicTitle] = useState<string | null>(null);
  const [activeInteractionMode, setActiveInteractionMode] = useState<'conversation' | 'simulation' | null>(null);
  const [huntToast, setHuntToast] = useState<string | null>(null);
  const [exitDestination, setExitDestination] = useState<ChatDestination | null>(null);
  const scrollRef = useRef<FlatList<Message>>(null);
  const sendingRef = useRef(false);
  const pendingSendRef = useRef<PendingChatRequest | null>(null);
  const teacherPanelRef = useRef<TeacherPanelHandle>(null);
  const finishAchievementBaselineRef = useRef<Set<string> | null | undefined>(undefined);

  const context = query.data?.context;
  const preferences = resolveChatPreferences(context?.profile?.fields);
  const { elapsedSeconds, currentPausedMs } = useConversationClock(
    context?.conversation.id,
    context?.conversation.fields.started_at,
  );
  const messages = useMemo(() => localMessages ?? context?.messages ?? [], [context?.messages, localMessages]);
  const messageIds = useMemo(() => new Set(messages.map((message) => message.id)), [messages]);
  const lastAssistantMessageId = useMemo(() => [...messages].reverse().find((message) => message.fields.role === 'assistant')?.id, [messages]);
  const corrections = useMemo(
    () => localCorrections ?? context?.corrections ?? [],
    [context?.corrections, localCorrections],
  );
  const huntWords = useMemo(() => parseHuntWords(context?.conversation.fields.hunt_words), [context?.conversation.fields.hunt_words]);
  const foundHuntWordIds = useMemo(() => new Set(messages.filter((message) => message.fields.role === 'user').flatMap((message) => detectHuntWords(message.fields.text, huntWords).map((word) => word.wordId))), [huntWords, messages]);
  const chatExit = useChatExit({
    conversationId: context?.conversation.id,
    initialStatus: context?.conversation.fields.status ?? 'missing',
    postAbandon: async () => {
      if (!context) throw new Error(t('ma.chat.conversationUnavailable'));
      const result = await apiRequest<TerminalPayload>(`/api/conversations/${context.conversation.id}/abandon`, { method: 'POST' });
      return { status: result.conversation?.fields.status ?? 'abandoned', redirectTo: result.redirectTo };
    },
    postFinish: async () => {
      if (!context) throw new Error(t('ma.chat.conversationUnavailable'));
      if (finishAchievementBaselineRef.current === undefined) {
        try {
          const persisted = await apiRequest<AchievementsPayload>('/api/achievements');
          finishAchievementBaselineRef.current = new Set(persisted.achievements.filter((item) => item.unlockedAt).map((item) => item.key));
        } catch {
          finishAchievementBaselineRef.current = null;
        }
      }
      const result = await apiRequest<TerminalPayload>(`/api/conversations/${context.conversation.id}/end`, {
        method: 'POST',
        body: JSON.stringify({ pausedMs: currentPausedMs(), vocabularyModel: 'surface-v1' }),
        timeoutMs: 120_000,
      });
      return { status: result.conversation?.fields.status ?? 'completed', redirectTo: result.redirectTo, achievementsUnlocked: result.achievementsUnlocked };
    },
    recoverFinishResult: async () => {
      if (!context) return { status: 'completed' };
      const persisted = await apiRequest<AchievementsPayload>('/api/achievements');
      const baseline = finishAchievementBaselineRef.current;
      return {
        status: 'completed',
        redirectTo: `/resumo?conversationId=${encodeURIComponent(context.conversation.id)}`,
        achievementsUnlocked: baseline instanceof Set
          ? persisted.achievements.filter((item) => item.unlockedAt && !baseline.has(item.key)).map(({ key, title, description }) => ({ key, title, description }))
          : undefined,
      };
    },
    reconcileStatus: async () => {
      if (!context) return 'missing';
      const result = await apiRequest<ChatPayload>(`/api/mobile/chat?conversationId=${encodeURIComponent(context.conversation.id)}`);
      return result.context?.conversation.fields.status ?? 'missing';
    },
    prepareTerminal: async () => {
      setTeacherOpen(false);
      await teacherPanelRef.current?.cancelAndWait();
    },
    cleanupAbandon: async () => {
      if (!context) return;
      await runTerminalCleanup([
        { family: 'audio-generation', run: () => { speechGenerationCoordinator.invalidate(); } },
        { family: 'audio-playback', run: async () => { await Promise.all([audioCoordinator.stop(), stopAllSegmentedSpeech()]); } },
        { family: 'dictation', run: () => stopSpeechRecognition() },
        { family: 'pending-message', run: () => { pendingSendRef.current = null; setText(''); } },
        { family: 'pending-message', run: () => clearPendingChatMessage(context.conversation.id) },
        { family: 'learning-cache', run: async () => {
          if (!scope) return;
          await invalidateConversationOutcome(queryClient, scope, context.conversation.id);
          await queryClient.cancelQueries({ queryKey: learningKeys.chatDomain(scope), exact: false }, { silent: true });
          queryClient.removeQueries({ queryKey: learningKeys.chat(scope, context.conversation.id), exact: true });
          queryClient.removeQueries({ queryKey: learningKeys.chat(scope, 'current'), exact: true });
        } },
      ]);
    },
    completeFinish: async (result) => {
      if (!context) return;
      await runTerminalCleanup([
        { family: 'audio-generation', run: () => { speechGenerationCoordinator.invalidate(); } },
        { family: 'audio-playback', run: async () => { await Promise.all([audioCoordinator.stop(), stopAllSegmentedSpeech()]); } },
        { family: 'dictation', run: () => stopSpeechRecognition() },
        { family: 'pending-message', run: () => { pendingSendRef.current = null; } },
        { family: 'pending-message', run: () => clearPendingChatMessage(context.conversation.id) },
        { family: 'achievements-storage', run: () => result.achievementsUnlocked?.length && scope ? storePendingAchievements(result.achievementsUnlocked as AchievementUnlock[], scope) : undefined },
        { family: 'learning-cache', run: async () => {
          if (!scope) return;
          await Promise.all([
            invalidateConversationOutcome(queryClient, scope, context.conversation.id),
            invalidateLearning(queryClient, scope, ['summary', 'achievements'], { summaryId: context.conversation.id }),
          ]);
        } },
        { family: 'feedback', run: () => playFeedback('complete') },
      ]);
    },
    onCleanupError: () => setError(t('ma.chat.cleanupError')),
    navigate: setExitDestination,
  });
  const reconcileChatExit = chatExit.reconcile;
  const suspendChatExit = chatExit.suspend;

  usePreventRemove(isActiveChatStatus(chatExit.status), ({ data }) => {
    chatExit.leave(data.action);
  });

  useEffect(() => {
    if (!exitDestination) return;
    router.replace(exitDestination);
  }, [exitDestination]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      handleChatAppState(state, reconcileChatExit, suspendChatExit);
    });
    return () => subscription.remove();
  }, [reconcileChatExit, suspendChatExit]);

  useEffect(() => {
    if (!nearBottom.current) return;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [messages.length, sending]);

  useEffect(() => {
    const id = context?.conversation.id;
    if (!id) return;
    let active = true;
    void loadPendingChatMessage(id).then((pending) => {
      if (!active || !pending) return;
      pendingSendRef.current = pending;
      setText((current) => current || pending.text);
    });
    return () => { active = false; };
  }, [context?.conversation.id]);

  const correctionsByMessage = useMemo(() => {
    const grouped = new Map<string, Correction[]>();
    for (const correction of corrections) grouped.set(correction.fields.message_id, [...(grouped.get(correction.fields.message_id) ?? []), correction]);
    return grouped;
  }, [corrections]);

  async function send(retryText?: string) {
    const clean = normalizeChatMessage(retryText ?? text);
    if (!clean || !context || sendingRef.current || !chatExit.canMutate) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    if (!retryText) setText('');
    setFailedText(null);
    setPendingText(clean);
    nearBottom.current = true;
    const request = resolvePendingChatRequest(clean, pendingSendRef.current);
    pendingSendRef.current = request;
    try {
      // Reject late native transcripts before the first asynchronous send operation.
      await stopSpeechRecognition();
      await savePendingChatMessage(context.conversation.id, request);
      const result = await apiRequest<SendPayload>(`/api/conversations/${context.conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: request.text, clientRequestId: request.clientRequestId }),
      });
      pendingSendRef.current = null;
      setPendingText(null);
      setNewReply(!nearBottom.current);
      setAutoPlayId(autoplay.enabled && AppState.currentState === 'active' ? result.assistantMessage.id : null);
      setLocalMessages((current) => [...(current ?? context.messages).filter((message) => message.id !== result.userMessage.id && message.id !== result.assistantMessage.id), result.userMessage, result.assistantMessage]);
      setLocalCorrections((current) => [...(current ?? context.corrections), ...(result.corrections ?? [])]);
      await clearPendingChatMessage(context.conversation.id).catch(() => undefined);
      if (scope) await invalidateLearning(queryClient, scope, ['words', 'vocabulary', 'home', 'progress']);
      const refreshed = await query.refetch();
      if (refreshed.isSuccess) { setLocalMessages(null); setLocalCorrections(null); }
      const target = Number(context.conversation.fields.target_user_message_count ?? 0);
      const previousUserMessages = messages.filter((message) => message.fields.role === 'user').length;
      if (target > 0 && previousUserMessages < target && previousUserMessages + 1 >= target) void playFeedback('goal');
      if (result.huntWordsFound?.length) {
        const names = result.huntWordsFound.map((word) => `“${word.lemma}”`).join(', ');
        setHuntToast(t(result.huntWordsFound.length === 1 ? 'ma.chat.huntedOne' : 'ma.chat.huntedMany', { words: names }));
        setTimeout(() => setHuntToast(null), 3200);
      }
    } catch (sendError) {
      setFailedText(clean);
      setError(sendError instanceof Error ? sendError.message : t('chat.sendError'));
    } finally {
      setPendingText(null);
      sendingRef.current = false;
      setSending(false);
    }
  }

  function openTeacher() {
    setAutoPlayId(null);
    pauseActiveSegmentedSpeech();
    setTeacherReady(false);
    setTeacherOpen(true);
  }

  async function changeTopic(change: TopicChange) {
    if (!context || sending || !chatExit.canMutate) return;
    setSending(true); setError(null);
    try {
      const data = await apiRequest<{ ok: true; topic?: { fields?: { title?: string } } }>(`/api/conversations/${context.conversation.id}/topic`, { method: 'PATCH', body: JSON.stringify(change) });
      setActiveTopicTitle(data.topic?.fields?.title ?? change.title);
      const last = messages.at(-1);
      if (last) setTopicMarkers((current) => ({ ...current, [last.id]: data.topic?.fields?.title ?? change.title }));
      setActiveInteractionMode(change.interactionMode);
      setTopicDialogOpen(false);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : t('chat.changeTopicError')); }
    finally { setSending(false); }
  }

  if (!scope || query.isLoading) return <SafeAreaView style={styles.state}><LoadingState section="chat" title={t('ma.chat.welcomeLoading')} /></SafeAreaView>;
  if (query.error) return <StateScreen text={query.error.message} onRetry={() => void query.refetch()} />;
  if (!context) return <ConversationStartScreen />;

  const userMessages = messages.filter((message) => message.fields.role === 'user').length;
  const target = Number(context.conversation.fields.target_user_message_count ?? 0);
  const isActive = isActiveChatStatus(chatExit.status);
  const terminalBusy = chatExit.busy === 'abandon' || chatExit.busy === 'finish';
  const sessionNativeLanguage = context.conversation.fields.native_language_code ?? 'pt-BR';
  const replyLanguage = displayLanguage(context.conversation.fields.target_language_code ?? context.profile?.fields.language_code ?? 'EN', t);
  const renderAssistantTranslation = (message: Message) => <MessageActions vocabularyPolicy={query.data?.vocabularyPolicy} conversationId={context.conversation.id} messageId={message.id} copyEnabled={false} label={t('chat.copyAi')} nativeLanguageCode={context.conversation.fields.native_language_code ?? 'pt-BR'} sourceLanguage={context.profile?.fields.language_code ?? message.fields.language_detected ?? 'en'} text={message.fields.text} />;
  return (
    <MessageAudioSessionProvider sessionId={`${scope.userId}:${scope.profileId}:${context.conversation.id}`}><SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
      <KeyboardViewport behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <TeacherPanel conversationId={context.conversation.id} nativeLanguageCode={context.conversation.fields.native_language_code ?? 'pt-BR'} onResponse={() => setTeacherReady(true)} onBusyChange={setTeacherBusy} onClose={() => setTeacherOpen(false)} readOnly={!chatExit.canMutate} ref={teacherPanelRef} topicTitle={activeTopicTitle ?? context.topicTitle} visible={teacherOpen} />
        <ChatExitDialog busy={terminalBusy} dialog={chatExit.dialog} disabled={sending || teacherBusy || chatExit.busy === 'reconcile'} error={chatExit.error} onAbandon={() => void chatExit.abandon()} onContinue={chatExit.continue} onFinish={() => void chatExit.finish()} />
        {topicDialogOpen ? <ChangeTopicModal currentTitle={activeTopicTitle ?? context.topicTitle} nativeLanguageCode={context.conversation.fields.native_language_code ?? 'pt-BR'} busy={sending || !chatExit.canMutate} initialMode={activeInteractionMode ?? context.conversation.fields.interaction_mode ?? 'conversation'} onCancel={() => setTopicDialogOpen(false)} onConfirm={(change) => void changeTopic(change)} /> : null}
        <View style={styles.header}>
          <IconButton label={t('chat.exit')} name="chevron-left" onPress={() => chatExit.leave()} />
          <Pressable accessibilityLabel={t('ma.chat.changeTopic')} accessibilityRole="button" disabled={sending || !chatExit.canMutate} onPress={() => setTopicDialogOpen(true)} style={styles.headerCopy}><Text numberOfLines={1} style={styles.title}>{activeTopicTitle ?? context.topicTitle}</Text><Text accessibilityLabel={t('ma.chat.elapsed', { time: formatConversationTime(elapsedSeconds) })} style={styles.subtitle}>{context.profile?.fields.language_code?.toUpperCase() ?? 'EN'} · {target ? t('ma.chat.messageGoal', { done: String(userMessages), total: String(target) }) : t('ma.chatStart.freeTitle')} · {formatConversationTime(elapsedSeconds)}</Text></Pressable>

          {isActive ? <Pressable accessibilityRole="button" disabled={sending || !chatExit.canMutate} onPress={chatExit.requestFinish} style={styles.finishHeader}><Text style={styles.finishHeaderText}>{t('ma.chat.complete')}</Text></Pressable> : null}
        </View>

        <Text style={styles.sessionLanguage}>{sessionNativeLanguage === nativeLanguageCode
          ? t('ma.chat.replyLanguage', { language: replyLanguage })
          : t('ma.chat.replyAndHelpLanguage', { replyLanguage, helpLanguage: displayLanguage(sessionNativeLanguage, t) })}</Text>

        {huntWords.length ? <View accessibilityLabel={t('ma.chat.huntProgress', { done: String(foundHuntWordIds.size), total: String(huntWords.length) })} style={styles.huntMission}>
          <Pressable accessibilityRole="button" accessibilityLabel={t(missionExpanded ? 'ma.chat.huntCollapse' : 'ma.chat.huntExpand')} accessibilityState={{ expanded: missionExpanded }} onPress={() => setMissionExpanded((value) => !value)} style={styles.huntHeading}>
            <Text style={styles.huntTitle}>{t('ma.chat.wordsPractice')}</Text>
            <Text style={styles.huntCount}>{t('ma.chat.count', { done: String(foundHuntWordIds.size), total: String(huntWords.length) })}</Text>
            <TalkitoIcon name={missionExpanded ? 'chevron-down' : 'chevron-right'} size={18} />
          </Pressable>
          {missionExpanded ? <View style={styles.huntWords}>{huntWords.map((word) => {
            const found = foundHuntWordIds.has(word.wordId);
            return <View key={word.wordId} accessibilityLabel={`${word.lemma}, ${word.translation}, ${t(found ? 'ma.chat.huntDone' : 'ma.chat.huntTodo')}`} style={[styles.huntChip, found && styles.huntChipFound]}>
              <View style={styles.huntChipHeading}>{found ? <TalkitoIcon name="check" size={16} /> : null}<Text style={[styles.huntChipText, found && styles.huntChipTextFound]}>{word.lemma}</Text></View>
              <Text style={styles.huntTranslation}>{word.translation}</Text>
            </View>;
          })}</View> : null}
        </View> : null}
        {huntToast ? <Text accessibilityLiveRegion="polite" style={styles.huntToast}>{huntToast}</Text> : null}
        {isActive && chatExit.needsReconciliation && chatExit.busy !== 'reconcile' && !chatExit.dialog ? <View accessibilityLiveRegion="assertive" style={styles.reconciliation}><Text style={styles.reconciliationText}>{chatExit.error ?? t('ma.chat.reconcile')}</Text><Pressable onPress={() => void chatExit.reconcile()} style={styles.reconciliationButton}><Text style={styles.reconciliationButtonText}>{t('ma.chat.verify')}</Text></Pressable></View> : null}
        <FlatList<Message> ItemSeparatorComponent={({ leadingItem }: { leadingItem: Message }) => topicMarkers[leadingItem.id] ? <Text accessibilityLiveRegion="polite" style={styles.topicMarker}>{t('ma.chat.newTopic', { topic: topicMarkers[leadingItem.id] })}</Text> : null} onViewableItemsChanged={onViewableItemsChanged} onScrollToIndexFailed={({ index, averageItemLength }) => { scrollRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false }); }} data={messages} keyExtractor={(message) => message.id} initialNumToRender={12} maxToRenderPerBatch={8} windowSize={7} onContentSizeChange={() => { if (nearBottom.current) scrollRef.current?.scrollToEnd({ animated: false }); }} contentContainerStyle={styles.messages} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" onScroll={({ nativeEvent }) => { nearBottom.current = nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - nativeEvent.contentOffset.y < 100; if (nearBottom.current) setNewReply(false); }} scrollEventThrottle={100} ref={scrollRef}
          renderItem={({ item: message }) => message.fields.role === 'assistant' ? (
            <View key={message.id} style={styles.aiRow}><Mascot size={34} role="conversador" /><View style={styles.aiBubble}>{preferences.audioEnabled ? <NativeMessageAudioPlayer autoPlay={message.id === autoPlayId && !teacherOpen} id={message.id} languageCode={context.profile?.fields.language_code ?? message.fields.language_detected ?? 'en'} preload={message.id === lastAssistantMessageId} renderTools={preferences.transcriptEnabled ? () => renderAssistantTranslation(message) : undefined} showTranscript={preferences.transcriptEnabled} text={message.fields.text} /> : preferences.transcriptEnabled ? <SelectableMessage renderTools={() => renderAssistantTranslation(message)} text={message.fields.text} textStyle={styles.messageText}>{message.fields.text}</SelectableMessage> : <Text style={styles.messageText}>{hiddenTranscriptLabel('assistant', false, locale)}</Text>}<ReportAiResponse messageId={message.id} /></View></View>
          ) : message.fields.role === 'user' ? (
            <View key={message.id}><View accessibilityLabel={preferences.transcriptEnabled ? undefined : hiddenTranscriptLabel('user', preferences.audioEnabled, locale)} style={styles.userBubble}>{preferences.transcriptEnabled ? <SelectableMessage renderTools={() => <MessageActions vocabularyPolicy={query.data?.vocabularyPolicy} conversationId={context.conversation.id} messageId={message.id} copyEnabled={false} label={t('chat.copyUser')} nativeLanguageCode={context.conversation.fields.native_language_code ?? 'pt-BR'} onChatBubble sourceLanguage={context.profile?.fields.language_code ?? message.fields.language_detected ?? 'en'} text={message.fields.text} />} text={message.fields.text} textStyle={styles.userText}>{highlightHuntWords(message.fields.text, huntWords)}</SelectableMessage> : <Text style={styles.userText}>{hiddenTranscriptLabel('user', preferences.audioEnabled, locale)}</Text>}</View>{(correctionsByMessage.get(message.id) ?? []).map((correction) => <ChatCorrection key={correction.id} original={correction.fields.original_text} corrected={correction.fields.corrected_text} explanation={correction.fields.explanation} />)}</View>
          ) : null}
          ListFooterComponent={<View style={styles.footer}>
          {pendingText ? <View style={styles.userBubble}><Text style={styles.userText}>{pendingText}</Text><Text style={styles.pendingLabel}>{t('ma.chat.sending')}</Text></View> : null}
          {sending ? <View accessibilityLiveRegion="polite" style={styles.aiRow}><Mascot size={34} role="conversador" /><View style={styles.typing}><ChatLoadingPulse /><Text style={styles.subtitle}>{t('ma.chat.aiResponding')}</Text></View></View> : null}
          {failedText ? <View style={styles.failedBubble}><Text style={styles.messageText}>{failedText}</Text><Text style={styles.explanation}>{t('ma.chat.sendUnconfirmed')}</Text><View style={styles.retryActions}><Pressable accessibilityRole="button" disabled={sending || !chatExit.canMutate} onPress={() => void send(failedText)} style={styles.retryButton}><Text style={styles.helpText}>{t('common.retry')}</Text></Pressable><Pressable accessibilityRole="button" onPress={() => { setText((draft) => draft ? `${draft}\n${failedText}` : failedText); setFailedText(null); setError(null); }} style={styles.retryButton}><Text style={styles.helpText}>{t('ma.chat.edit')}</Text></Pressable></View></View> : null}
          {error ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text> : null}
          {!isActive ? <View style={styles.closedNotice}><Text style={styles.closedText}>{t('ma.chat.closedReadOnly')}</Text></View> : null}
        </View>} />
        {newReply ? <Pressable accessibilityRole="button" onPress={() => { nearBottom.current = true; setNewReply(false); scrollRef.current?.scrollToEnd({ animated: true }); }} style={styles.newReply}><Text style={styles.helpText}>{t('ma.chat.newResponse')}</Text></Pressable> : null}
        <View pointerEvents="box-none" style={styles.helpRail}><Pressable accessibilityLabel={t('ma.chat.openTeacher')} accessibilityRole="button" onPress={openTeacher} style={styles.helpButton}><Mascot size={30} role="professor" /><Text style={styles.helpText}>{teacherBusy ? t('ma.chat.helpPreparing') : teacherReady && !teacherOpen ? t('ma.chat.helpReady') : t('ma.chat.helpAsk')}</Text></Pressable></View>
        <ActiveChatAudio visibleIds={visibleMessageIds} messageIds={messageIds} onLocate={(id) => { const index = messages.findIndex((message) => message.id === id); if (index >= 0) scrollRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.4 }); }} />
        {isActive ? <View style={styles.composer}><SpeechInput microphoneDisabled={sending} disabled={terminalBusy} locale={speechLocale(context.profile?.fields.language_code)} onChangeText={setText} value={text} variant="composer" /><Pressable accessibilityLabel={t('chat.send')} accessibilityRole="button" accessibilityState={{ disabled: sending || Boolean(failedText) || !text.trim() || !chatExit.canMutate, busy: sending }} disabled={sending || Boolean(failedText) || !text.trim() || !chatExit.canMutate} onPress={() => void send()} style={[styles.sendButton, (!text.trim() || sending || !chatExit.canMutate) && styles.disabled]}><TalkitoIcon name="send" color={onSolid.chat} size={22} /></Pressable></View> : null}
      </KeyboardViewport>
    </SafeAreaView></MessageAudioSessionProvider>
  );
}

function speechLocale(code?: string) { return code === 'es' ? 'es-ES' : code === 'fr' ? 'fr-FR' : code === 'it' ? 'it-IT' : code === 'ja' ? 'ja-JP' : code === 'zh' ? 'zh-CN' : code === 'hi' ? 'hi-IN' : 'en-US'; }
function highlightHuntWords(text: string, words: HuntWord[]) {
  const forms = words.flatMap((word) => [word.lemma, ...word.forms]).map((form) => form.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!forms.length) return text;
  try {
    const escaped = forms.map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const regex = new RegExp(`(?<![\\p{L}\\p{N}_])(${escaped})(?![\\p{L}\\p{N}_])`, 'giu');
    const known = new Set(forms.map((form) => form.toLocaleLowerCase()));
    return text.split(regex).map((part, index) => known.has(part.toLocaleLowerCase()) ? <Text key={`${part}-${index}`} style={styles.huntHighlight}>{part}</Text> : part);
  } catch { return text; }
}

function StateScreen({ text, detail, onRetry, retryLabel }: { text: string; detail?: string; onRetry?: () => void; retryLabel?: string }) { const { t } = useUiLanguage(); return <SafeAreaView style={styles.state}><Mascot size={96} variant="full" /><Text style={styles.stateTitle}>{text}</Text>{detail ? <Text style={styles.subtitle}>{detail}</Text> : null}{onRetry ? <Pressable onPress={onRetry} style={styles.primary}><Text style={styles.primaryText}>{retryLabel ?? t('common.retry')}</Text></Pressable> : null}</SafeAreaView>; }

function displayLanguage(code: string, t: ReturnType<typeof useUiLanguage>['t']) {
  const keys = { 'PT-BR': 'language.pt-BR', ES: 'language.es', EN: 'language.en', FR: 'language.fr', IT: 'language.it', JA: 'language.ja', ZH: 'language.zh', HI: 'language.hi' } as const;
  const normalized = code.toUpperCase();
  return normalized in keys ? t(keys[normalized as keyof typeof keys]) : code;
}

const styles = StyleSheet.create({
  sessionLanguage: { paddingHorizontal: 14, paddingVertical: 8, color: colors.brandText, backgroundColor: colors.brandSoft, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  topicMarker: { padding: 12, textAlign: 'center', color: colors.muted, fontSize: 12 },
  failedBubble: { padding: 14, gap: 8, borderRadius: 16, backgroundColor: colors.dangerSoft }, retryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, retryButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 }, newReply: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', marginLeft: 16, paddingHorizontal: 16, borderRadius: 24, backgroundColor: colors.brandSoft },
  footer: { gap: 16, marginTop: 16 },
  pendingLabel: { color: '#FFFFFF', opacity: 0.8, fontSize: 12, marginTop: 6 }, helpRail: { height: 0, zIndex: 2, alignItems: 'flex-end' }, helpButton: { position: 'absolute', bottom: 12, right: 16, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 24, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.brand, elevation: 3, shadowColor: colors.chatDeep, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }, helpText: { color: colors.brandText, fontWeight: '700', fontSize: 14 },
  safe: { flex: 1, backgroundColor: colors.background }, flex: { flex: 1 }, header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.surface }, headerButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.brandSoft }, headerButtonText: { color: colors.brandText, fontSize: 32, lineHeight: 34, fontWeight: '700' }, headerCopy: { flex: 1, minHeight: 48, justifyContent: 'center' }, title: { color: colors.text, fontSize: 18, fontWeight: '900' }, subtitle: { color: colors.muted, lineHeight: 20, textAlign: 'center' }, teacherButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.brandSoft }, teacherButtonText: { fontSize: 18 }, finishHeader: { paddingHorizontal: 6, paddingVertical: 9 }, finishHeaderText: { color: colors.brandText, fontSize: 12, fontWeight: '900' }, quickActions: { paddingHorizontal: 12, paddingVertical: 8, gap: 7, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, quickAction: { minHeight: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: colors.brandSoft }, quickActionText: { color: colors.brandText, fontSize: 13, fontWeight: '600' }, huntMission: { gap: 8, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, huntHeading: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }, huntTitle: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '900' }, huntCount: { color: colors.wordsText, fontSize: 13, fontWeight: '800' }, huntWords: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' }, huntChip: { maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, gap: 2, borderRadius: radii.medium, backgroundColor: colors.wordsSoft }, huntChipFound: { backgroundColor: colors.brandSoft }, huntChipHeading: { flexDirection: 'row', alignItems: 'center', gap: 4 }, huntChipText: { flexShrink: 1, color: colors.wordsText, fontSize: 14, fontWeight: '900' }, huntChipTextFound: { color: colors.brandText }, huntTranslation: { color: colors.muted, fontSize: 12, textAlign: 'center' }, huntToast: { marginHorizontal: 12, marginTop: 8, padding: 11, borderRadius: radii.medium, backgroundColor: colors.brand, color: onSolid.brand, fontWeight: '900', textAlign: 'center' }, reconciliation: { margin: 12, gap: 8, padding: 12, borderRadius: radii.medium, backgroundColor: colors.dangerSoft }, reconciliationText: { color: colors.danger, fontWeight: '700', textAlign: 'center' }, reconciliationButton: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: radii.small, backgroundColor: colors.surface }, reconciliationButtonText: { color: colors.danger, fontWeight: '900' }, huntHighlight: { color: '#FFFFFF', textDecorationLine: 'underline', fontWeight: '900' }, messages: { padding: 16, paddingBottom: 82, gap: 20 }, aiRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 }, avatar: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.brandSoft }, aiBubble: { maxWidth: '82%', gap: 10, padding: 14, borderRadius: radii.large, borderTopLeftRadius: 6, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, userBubble: { maxWidth: '84%', alignSelf: 'flex-end', padding: 14, borderRadius: radii.large, borderTopRightRadius: 6, backgroundColor: colors.brandText }, messageText: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '600' }, userText: { color: '#FFFFFF', fontSize: 16, lineHeight: 23, fontWeight: '700' }, audioAction: { color: colors.brandText, fontWeight: '900' }, explanation: { color: colors.muted, lineHeight: 20 }, typing: { flexDirection: 'row', gap: 9, padding: 14, borderRadius: radii.large, backgroundColor: colors.surface }, error: { padding: 13, borderRadius: radii.medium, backgroundColor: colors.dangerSoft, color: colors.danger, fontWeight: '700' }, finalizeButton: { minHeight: 50, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.chat, borderRadius: radii.medium, backgroundColor: colors.surface }, finalizeText: { color: colors.brandText, fontWeight: '900' }, abandonButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' }, abandonText: { color: colors.danger, fontWeight: '800' }, closedNotice: { padding: 14, borderRadius: radii.medium, backgroundColor: colors.brandSoft }, closedText: { color: colors.brandText, fontWeight: '800', textAlign: 'center' }, composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface }, sendButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.chat }, sendText: { color: onSolid.chat, fontSize: 22, fontWeight: '900' }, disabled: { opacity: 0.4 }, state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28, backgroundColor: colors.background }, stateIcon: { fontSize: 54 }, stateTitle: { color: colors.text, fontSize: 24, fontWeight: '900', textAlign: 'center' }, primary: { minHeight: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, borderRadius: radii.medium, backgroundColor: colors.brand, borderBottomWidth: 3, borderBottomColor: colors.brandDeep }, primaryText: { color: onSolid.brand, fontWeight: '900' },
});
