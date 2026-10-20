import { speechLocaleFor, translateUi, type InterfaceLocale, type AudioRate, type NativeLanguageCode } from '@talkito/contracts';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { BackButton } from '@/components/BackButton';

import { requestCaptionedSpeech } from '@/api/speech';
import { createSegmentedAudioAdapter } from '@/audio/AudioCoordinator';
import { savePlaybackRate } from '@/audio/audio-state';
import { recordFirstPlayingMetric } from '@/audio/playback-metrics';
import { SegmentedSpeechPlayer, stopAllSegmentedSpeech, type SpeechPlaybackState } from '@/audio/SegmentedSpeechPlayer';
import { useScopedPlaybackRate } from '@/audio/use-playback-rate';
import { getSupabaseClient } from '@/auth/client';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AudioSpeedControl } from '@/components/AudioSpeedControl';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { SpeechInput, stopSpeechRecognition } from '@/speech/SpeechInput';
import { colors, radii, spacing } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

import {
  buildNewWordsAttemptPayload,
  buildPracticeDisclosure,
  NEW_WORDS_ANSWER_MAX_LENGTH,
  type NewWordPreview,
  type NewWordsJudgment,
  type NewWordsSentence,
} from './contract';
import { createNewWordsAudioEventBridge } from './new-words-audio-events';
import { useNewWordsAdvance } from './useNewWordsAdvance';

export type NewWordsAttemptPayload = ReturnType<typeof buildNewWordsAttemptPayload>;

type PracticeProps = {
  nativeLanguageCode?: NativeLanguageCode;
  sessionId: string;
  sentence: NewWordsSentence;
  nextSentence: NewWordsSentence | null;
  word: NewWordPreview | null;
  languageCode: string;
  answeredCount: number;
  sentenceCount: number;
  wordIndex: number;
  wordCount: number;
  judgment: NewWordsJudgment | null;
  senseCreated: boolean;
  busy: boolean;
  error: string | null;
  clientAttemptId: string;
  onSubmit: (payload: NewWordsAttemptPayload) => void;
  onAdvance: () => void;
  onAbandon: () => Promise<void> | void;
};

export function NewWordsPractice({
  sessionId,
  sentence,
  nextSentence,
  word,
  languageCode,
  nativeLanguageCode = 'pt-BR',
  answeredCount,
  sentenceCount,
  wordIndex,
  wordCount,
  judgment,
  senseCreated,
  busy,
  error,
  clientAttemptId,
  onSubmit,
  onAdvance,
  onAbandon,
}: PracticeProps) {
  const { t, locale, nativeLanguageCode: accountNativeLanguage } = useUiLanguage();
  const [answer, setAnswer] = useState('');
  const [usedSpeech, setUsedSpeech] = useState(false);
  const [audioReplayCount, setAudioReplayCount] = useState(0);
  const [audioFailed, setAudioFailed] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const startedAt = useRef(0);
  const advance = useNewWordsAdvance(() => {
    void stopSpeechRecognition().catch(() => undefined);
    onAdvance();
  });
  const disclosure = buildPracticeDisclosure({ sentence: sentence.sentence, word, answer, judgment });

  useEffect(() => {
    startedAt.current = Date.now();
  }, [sentence.id]);

  useEffect(() => {
    if (judgment) advance.schedule();
  }, [advance, judgment]);

  function submit() {
    if (!answer.trim() || judgment || busy) return;
    void stopSpeechRecognition().catch(() => undefined);
    onSubmit(buildNewWordsAttemptPayload({
      sessionId,
      sentenceId: sentence.id,
      clientAttemptId,
      userTranslation: answer,
      startedAt: startedAt.current,
      usedSpeech,
      audioReplayCount,
      audioFailed,
    }));
  }

  async function abandon() {
    advance.cancel();
    await Promise.all([
      stopSpeechRecognition().catch(() => undefined),
      stopAllSegmentedSpeech().catch(() => undefined),
    ]);
    setExitOpen(false);
    await onAbandon();
  }

  function advanceNow() {
    advance.cancel();
    void stopSpeechRecognition().catch(() => undefined);
    onAdvance();
  }

  return (
    <View style={styles.screen}>
      <View style={styles.topRow}>
        <BackButton label={t("review.exit")} onPress={() => setExitOpen(true)} />
        <Text style={styles.counter}>{t('practice.sentencesProgress', { done: String(answeredCount), total: String(sentenceCount) })}{wordIndex >= 0 ? ` · ${t('practice.wordProgress', { index: String(wordIndex + 1), total: String(wordCount) })}` : ''}</Text>
      </View>
      {accountNativeLanguage !== nativeLanguageCode ? <Text style={styles.targetHint}>{t("practice.originalLanguage", { language: t(`language.${nativeLanguageCode}`) })}</Text> : null}
      <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: sentenceCount, now: answeredCount }} style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round((answeredCount / Math.max(1, sentenceCount)) * 100)}%` }]} />
      </View>

      <View accessibilityLabel={t("practice.sentenceLabel")} style={styles.recallCard}>
        <Text style={styles.promptLabel}>{t("practice.translate", { language: t(`language.${nativeLanguageCode}`) })}</Text>
        <Text style={styles.sentence}>
          {disclosure.target ? <>{disclosure.target.before}<Text style={styles.target}>{disclosure.target.match}</Text>{disclosure.target.after}</> : sentence.sentence}
        </Text>
        {disclosure.targetHint ? <Text style={styles.targetHint}>{disclosure.targetHint}</Text> : null}
        {sentence.supportWords?.length ? (
          <View style={styles.supportWords} accessibilityLabel={t("practice.support")}>
            <Text style={styles.answerLabel}>{t("practice.support")}</Text>
            <Text style={styles.targetHint}>{t("practice.supportDescription")}</Text>
            {sentence.supportWords.map((hint) => <Text key={hint.text} style={styles.targetHint}>{hint.text} · {hint.translation}</Text>)}
          </View>
        ) : null}
        <NewWordsSpeechPlayer
          autoplay
          id={`sentence:${sessionId}:${sentence.id}`}
          languageCode={languageCode}
          label={t("practice.listenAgain")}
          onAudioEnded={() => advance.audioEnded()}
          onAudioFailed={() => {
            setAudioFailed(true);
            advance.audioInterrupted();
          }}
          onAudioStarted={() => advance.audioStarted(false)}
          onAudioInterrupted={() => advance.audioInterrupted()}
          onReplayRequested={() => advance.replayRequested()}
          onReplayStarted={() => {
            setAudioReplayCount((count) => count + 1);
            advance.replayStarted();
          }}
          text={sentence.audioText || sentence.sentence}
        />
        {nextSentence ? <NewWordsSpeechPreload id={`sentence:${sessionId}:${nextSentence.id}`} languageCode={languageCode} text={nextSentence.audioText || nextSentence.sentence} /> : null}
      </View>

      {!judgment ? (
        <View style={styles.attempt}>
          <Text style={styles.answerLabel}>{t('practice.answerLanguage', { language: t(`language.${nativeLanguageCode}`) })}</Text>
          <SpeechInput
            disabled={busy}
            locale={speechLocaleFor(nativeLanguageCode)}
            onChangeText={setAnswer}
            onSpeechUsed={() => setUsedSpeech(true)}
            maxLength={NEW_WORDS_ANSWER_MAX_LENGTH}
            value={answer}
          />
          <ActionButton
            busy={busy}
            busyLabel={t("practice.evaluating")}
            disabled={!answer.trim()}
            fullWidth
            label={t("practice.submitTranslation")}
            onPress={submit}
            section="words"
          />
        </View>
      ) : (
        <View accessibilityLiveRegion="polite" style={styles.reveal}>
          <View><Text style={styles.revealLabel}>{t("practice.expectedTranslation")}</Text><Text style={styles.expected}>{judgment.correctedTranslation}</Text></View>
          <View><Text style={styles.revealLabel}>{t("practice.yourTranslationLabel")}</Text><Text style={styles.answer}>{answer}</Text></View>
          <Text style={[styles.verdict, verdictStyle(judgment.verdict)]}>{verdictLabel(judgment.verdict, locale)}</Text>
          {judgment.feedback.trim() ? <Text style={styles.feedback}>{judgment.feedback}</Text> : null}
          {judgment.newSenseTranslation ? <Text style={styles.sense}>{senseCreated ? t('practice.senseAdded', { meaning: judgment.newSenseTranslation }) : t('practice.senseExisting')}</Text> : null}
          <Pressable accessibilityLabel={t("practice.nextSentence")} accessibilityRole="button" onPress={advanceNow} style={styles.advanceButton}>
            <View style={styles.advanceBar} />
            <Text style={styles.advanceText}>{t("practice.continueNow")}</Text>
          </Pressable>
        </View>
      )}
      {error ? <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <ConfirmDialog
        busy={busy}
        cancelLabel={t("practice.keepTranslating")}
        confirmLabel={t("practice.abandon")}
        description={t("practice.exitDescription")}
        onCancel={() => setExitOpen(false)}
        onConfirm={() => void abandon()}
        section="words"
        title={t("practice.exitQuestion")}
        visible={exitOpen}
      />
    </View>
  );
}

type SpeechPlayerProps = {
  id: string;
  text: string;
  languageCode: string;
  label: string;
  autoplay?: boolean;
  compact?: boolean;
  iconOnly?: boolean;
  onReplayRequested?: () => void;
  onReplayStarted?: () => void;
  onAudioStarted?: () => void;
  onAudioEnded?: () => void;
  onAudioInterrupted?: () => void;
  onAudioFailed?: () => void;
};

export function NewWordsSpeechPlayer({ id, text, languageCode, label, autoplay, compact, iconOnly, onReplayRequested, onReplayStarted, onAudioStarted, onAudioEnded, onAudioInterrupted, onAudioFailed }: SpeechPlayerProps) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const playbackRate = useScopedPlaybackRate(scope);
  const scopeUserId = scope?.userId;
  const scopeProfileId = scope?.profileId;
  const requestScope = useMemo(() => scopeUserId && scopeProfileId ? { userId: scopeUserId, profileId: scopeProfileId } : null, [scopeProfileId, scopeUserId]);
  const adapter = useMemo(() => createSegmentedAudioAdapter(async () => {
    const session = (await getSupabaseClient().auth.getSession()).data.session;
    if (!session) throw new Error(t('ml.common.sessionExpired'));
    return { Authorization: `Bearer ${session.access_token}` };
  }), [t]);
  const player = useMemo(() => new SegmentedSpeechPlayer({
    text,
    languageCode,
    ownerId: `new-words-audio:${id}`,
    adapter,
    request: (segment, signal) => requestCaptionedSpeech({ text: segment, languageCode, scope: requestScope, signal }),
    onFirstPlaying: recordFirstPlayingMetric,
  }), [adapter, id, languageCode, requestScope, text]);
  const [state, setState] = useState<SpeechPlaybackState>(() => player.getSnapshot());
  const callbacks = useRef({ onReplayRequested, onReplayStarted, onAudioStarted, onAudioEnded, onAudioInterrupted, onAudioFailed });
  const bridge = useRef<ReturnType<typeof createNewWordsAudioEventBridge> | null>(null);
  useEffect(() => {
    callbacks.current = { onReplayRequested, onReplayStarted, onAudioStarted, onAudioEnded, onAudioInterrupted, onAudioFailed };
  }, [onAudioEnded, onAudioFailed, onAudioInterrupted, onAudioStarted, onReplayRequested, onReplayStarted]);

  useEffect(() => {
    player.mount();
    const events = createNewWordsAudioEventBridge({
      onReplayRequested: () => callbacks.current.onReplayRequested?.(),
      onReplayStarted: () => callbacks.current.onReplayStarted?.(),
      onAudioStarted: () => callbacks.current.onAudioStarted?.(),
      onAudioEnded: () => callbacks.current.onAudioEnded?.(),
      onAudioInterrupted: () => callbacks.current.onAudioInterrupted?.(),
      onAudioFailed: () => callbacks.current.onAudioFailed?.(),
    });
    bridge.current = events;
    const unsubscribe = player.subscribe((next) => {
      setState(next);
      events.observe(next.status);
    });
    return () => { bridge.current = null; unsubscribe(); void player.dispose(); };
  }, [player]);

  useEffect(() => { player.setRate(playbackRate); }, [playbackRate, player]);
  useEffect(() => {
    if (!autoplay) return;
    void player.toggle();
  }, [autoplay, player]);

  function changeRate(rate: AudioRate) {
    player.setRate(rate);
    void savePlaybackRate(rate, scope).catch(() => undefined);
  }

  function replay() {
    bridge.current?.requestReplay();
    void player.seek(0);
  }

  if (state.status === 'error') {
    return <Text accessibilityLiveRegion="polite" style={styles.audioFallback}>{t('ml.audio.continueText')}</Text>;
  }
  const loading = state.status === 'loading' || state.status === 'buffering';
  return (
    <View style={[styles.audioControls, compact && styles.compactAudio]}>
      <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ busy: loading }} onPress={replay} style={[styles.audioButton, iconOnly && styles.iconOnlyAudioButton]}>
        <TalkitoIcon name={loading ? 'loader' : state.status === 'playing' ? 'pause' : state.status === 'ended' ? 'rotate-ccw' : 'volume'} size={22} />
        {!iconOnly ? <Text style={styles.audioButtonText}>{loading ? t('ml.audio.preparingEllipsis') : label}</Text> : null}
      </Pressable>
      {!compact ? <AudioSpeedControl onChange={changeRate} value={playbackRate} /> : null}
    </View>
  );
}

function NewWordsSpeechPreload({ id, text, languageCode }: Pick<SpeechPlayerProps, 'id' | 'text' | 'languageCode'>) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const scopeUserId = scope?.userId;
  const scopeProfileId = scope?.profileId;
  const requestScope = useMemo(() => scopeUserId && scopeProfileId ? { userId: scopeUserId, profileId: scopeProfileId } : null, [scopeProfileId, scopeUserId]);
  const adapter = useMemo(() => createSegmentedAudioAdapter(async () => {
    const session = (await getSupabaseClient().auth.getSession()).data.session;
    if (!session) throw new Error(t('ml.common.sessionExpired'));
    return { Authorization: `Bearer ${session.access_token}` };
  }), [t]);
  const player = useMemo(() => new SegmentedSpeechPlayer({
    text,
    languageCode,
    ownerId: `new-words-preload:${id}`,
    adapter,
    request: (segment, signal) => requestCaptionedSpeech({ text: segment, languageCode, scope: requestScope, signal }),
  }), [adapter, id, languageCode, requestScope, text]);

  useEffect(() => {
    void player.preload();
    return () => { void player.dispose(); };
  }, [player]);
  return null;
}

function verdictLabel(verdict: NewWordsJudgment['verdict'], locale: InterfaceLocale) {
  if (verdict === 'correct') return translateUi(locale, 'practice.correct');
  if (verdict === 'acceptable') return translateUi(locale, 'practice.acceptable');
  if (verdict === 'minor_error') return translateUi(locale, 'practice.minorError');
  return translateUi(locale, 'practice.incorrect');
}

function verdictStyle(verdict: NewWordsJudgment['verdict']) {
  return verdict === 'correct' || verdict === 'acceptable' ? styles.correct : verdict === 'minor_error' ? styles.minor : styles.incorrect;
}

const styles = StyleSheet.create({
  screen: { gap: spacing[4] },
  topRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  counter: { flex: 1, color: colors.wordsText, fontFamily: fontFamilies.extrabold, fontSize: 13, textAlign: 'right' },
  progressTrack: { height: 9, overflow: 'hidden', borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  progressFill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.words },
  recallCard: { minHeight: 230, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[6], borderWidth: 2, borderColor: colors.wordsSoft, borderRadius: radii.large, backgroundColor: colors.surface },
  promptLabel: { color: colors.muted, fontFamily: fontFamilies.extrabold, fontSize: 11, letterSpacing: 1 },
  sentence: { color: colors.text, fontFamily: fontFamilies.black, fontSize: 27, lineHeight: 36, textAlign: 'center' },
  supportWords: { marginTop: 12, padding: 12, borderRadius: 12, gap: 4 },
  target: { color: colors.wordsText, textDecorationLine: 'underline', textDecorationColor: colors.words },
  targetHint: { color: colors.wordsText, fontFamily: fontFamilies.bold, fontSize: 16, textAlign: 'center' },
  attempt: { gap: spacing[3] },
  answerLabel: { color: colors.text, fontFamily: fontFamilies.bold, fontSize: 16 },
  reveal: { gap: spacing[3], padding: spacing[5], borderWidth: 2, borderColor: colors.wordsSoft, borderRadius: radii.large, backgroundColor: colors.wordsSoft },
  revealLabel: { color: colors.muted, fontFamily: fontFamilies.bold, fontSize: 12 },
  expected: { marginTop: 3, color: colors.text, fontFamily: fontFamilies.black, fontSize: 20, lineHeight: 27 },
  answer: { marginTop: 3, color: colors.text, fontFamily: fontFamilies.bold, fontSize: 17, lineHeight: 23 },
  feedback: { color: colors.text, fontSize: 15, lineHeight: 22 },
  verdict: { fontFamily: fontFamilies.black, fontSize: 19 },
  correct: { color: colors.brandText }, minor: { color: colors.progressText }, incorrect: { color: colors.dangerText },
  sense: { color: colors.wordsText, fontFamily: fontFamilies.bold, lineHeight: 20 },
  advanceButton: { minHeight: 48, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.surface },
  advanceBar: { position: 'absolute', left: 0, bottom: 0, width: '100%', height: 4, backgroundColor: colors.words },
  advanceText: { color: colors.wordsText, fontFamily: fontFamilies.extrabold },
  audioControls: { alignItems: 'center', justifyContent: 'center', gap: spacing[2] },
  compactAudio: { alignSelf: 'center' },
  audioButton: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2], paddingHorizontal: spacing[3], borderWidth: 1, borderColor: colors.words, borderRadius: radii.pill, backgroundColor: colors.wordsSoft },
  iconOnlyAudioButton: { width: 34, minHeight: 34, paddingHorizontal: 0 },
  audioButtonText: { color: colors.wordsText, fontFamily: fontFamilies.extrabold, fontSize: 13 },
  audioFallback: { color: colors.dangerText, fontFamily: fontFamilies.bold, fontSize: 13, textAlign: 'center' },
  error: { padding: spacing[3], color: colors.dangerText, fontFamily: fontFamilies.bold, borderRadius: radii.small, backgroundColor: colors.dangerSoft },
});
