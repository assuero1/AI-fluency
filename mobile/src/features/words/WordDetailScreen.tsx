import { translateUi } from '@talkito/contracts';
import { useCallback, useMemo, useReducer, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { invalidateLearning } from '@/api/invalidate-learning';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { BottomSheet } from '@/components/BottomSheet';
import { AppBottomNav } from '@/components/AppBottomNav';
import { BackButton } from '@/components/BackButton';
import { ActionButton } from '@/components/ActionButton';
import { LoadingState } from '@/components/LoadingState';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';
import { createPracticeNavigationController } from '@/features/practice-navigation-controller';
import { useUiLanguage } from '@/i18n/LanguageProvider';
import { initialWordDetailActions, reduceWordDetailActions, saveWordSense, senseLastUsedLabel, stopWordDetailAudio } from './word-detail-contract';
import { stopWordPronunciation, WordPronunciationButton } from './WordPronunciationButton';

type Sense = { id: string; translation: string; partOfSpeech: string; exampleSentence: string; isPrimary: boolean; reviewState: 'new' | 'learning' | 'review' | 'difficult' | 'suspended'; reviewStreak: number; lapseCount: number; needsReview: boolean; totalUses: number; lastUsedAt?: string | null };
type Word = { id: string; displayText: string; translation: string; partOfSpeech: string; totalUses: number; unassignedChatUses?: number; conversationCount: number; correctionCount: number; needsReview: boolean; strengthScore: number; strengthLevel: 'new' | 'learning' | 'consolidating' | 'strong' };
type DetailPayload = { ok: true; languageCode: string; word: Word; senses: Sense[] };

export function WordDetailScreen() {
  const { t, locale } = useUiLanguage();
  const scope = useLearningScope();
  const params = useLocalSearchParams<{ wordId?: string }>();
  const wordId = Array.isArray(params.wordId) ? params.wordId[0] : params.wordId;
  const queryClient = useQueryClient();
  const query = useQuery({ ...learningQueryOptions(scope && wordId ? scope : null, (activeScope) => learningKeys.word(activeScope, wordId!), ({ signal }) => apiRequest<DetailPayload>(`/api/words/${encodeURIComponent(wordId!)}?includeSenseUsageDates=1`, { signal })) });
  const [translation, setTranslation] = useState('');
  const [partOfSpeech, setPartOfSpeech] = useState('');
  const [example, setExample] = useState('');
  const [senseOpen, setSenseOpen] = useState(false);
  const [actions, dispatch] = useReducer(reduceWordDetailActions, initialWordDetailActions);
  const [senseError, setSenseError] = useState<string | null>(null);
  const [practiceState, setPracticeState] = useState({ busyKey: null as string | null, error: null as string | null });
  const [copied, setCopied] = useState(false);
  const senseLock = useRef(false);
  const practiceController = useMemo(() => createPracticeNavigationController(setPracticeState, (error) => error instanceof Error ? error.message : t('ml.common.practiceFailed')), [t]);
  const audioOwnerId = useMemo(() => `word-detail:${scope?.userId ?? 'none'}:${scope?.profileId ?? 'none'}:${wordId ?? 'none'}`, [scope?.profileId, scope?.userId, wordId]);

  useFocusEffect(useCallback(() => {
    practiceController.focus();
    return () => {
      practiceController.blur();
      void stopWordDetailAudio(audioOwnerId, { stop: stopWordPronunciation });
    };
  }, [audioOwnerId, practiceController]));

  async function addSense() {
    if (!wordId || !translation.trim() || senseLock.current) return;
    senseLock.current = true; dispatch({ type: 'sense', pending: true }); setSenseError(null);
    try {
      await saveWordSense(wordId, { translation, partOfSpeech, exampleSentence: example }, {
        request: (path, init) => apiRequest(path, init),
        refetch: () => query.refetch(),
        invalidateWords: () => scope ? invalidateLearning(queryClient, scope, ['words']) : Promise.resolve(),
      });
      setTranslation(''); setPartOfSpeech(''); setExample('');
      setSenseOpen(false);
    } catch (requestError) { setSenseError(message(requestError, locale)); }
    finally { senseLock.current = false; dispatch({ type: 'sense', pending: false }); }
  }

  async function practice() {
    if (!wordId) return;
    await practiceController.run('word-practice',
      () => apiRequest<{ ok: true; redirectTo: string }>(`/api/words/${encodeURIComponent(wordId)}/practice`, { method: 'POST', body: JSON.stringify({ vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1' }) }),
      (data) => {
      const conversationId = new URL(data.redirectTo, 'https://talkito.local').searchParams.get('conversationId');
      router.push(conversationId ? { pathname: '/chat', params: { conversationId } } : '/chat');
      });
  }

  async function copyWord() {
    if (!query.data) return;
    await Clipboard.setStringAsync(query.data.word.displayText);
    setCopied(true);
  }

  const data = query.data;
  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
          <BackButton label={t('review.backWords')} />
          {!scope || query.isLoading ? <LoadingState section="words" title={t('ml.detail.loading')} variant="inline" /> : null}
          {query.error ? <ErrorText text={query.error.message} /> : null}
          {data ? <>
            <View style={styles.hero}><View style={[styles.icon, data.word.needsReview && styles.warningIcon]}><TalkitoIcon name="book-open" size={54} /></View><View style={styles.flex}><Text style={styles.title}>{data.word.displayText}</Text><Text style={styles.translation}>{data.word.translation}</Text><View style={styles.pills}>{data.word.partOfSpeech ? <Pill text={data.word.partOfSpeech} /> : null}<Pill warning={data.word.needsReview} text={data.word.needsReview ? t('ml.words.reviewNow') : t('ml.detail.inPractice')} /></View><Text style={styles.muted}>{t('ml.detail.mastery', { level: strengthLabel(data.word.strengthLevel, locale), score: String(data.word.strengthScore) })}</Text></View></View>
            <View style={styles.metrics}><Metric label={t('ml.detail.uses')} value={data.word.totalUses} /><Metric label={t('ml.detail.conversations')} value={data.word.conversationCount} /><Metric label={t('ml.detail.corrections')} value={data.word.correctionCount} /></View>
            {Boolean(data.word.unassignedChatUses) ? <Text style={styles.muted}>{t('ml.detail.generalChatUses', { count: data.word.unassignedChatUses! })}</Text> : null}
            <View style={styles.actionRow}><WordPronunciationButton languageCode={data.languageCode} ownerId={audioOwnerId} text={data.word.displayText} /><ActionButton icon={<TalkitoIcon name="copy" size={20} />} label={copied ? t('ml.detail.copied') : t('ml.detail.copyWord')} onPress={() => void copyWord()} section="words" style={styles.action} variant="outline" /></View>
            <View style={styles.section}><View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{t('ml.detail.meanings')}</Text><Pill text={t('ml.detail.meaningCount', { count: data.senses.length })} /></View>{data.senses.map((sense) => <View key={sense.id} style={styles.sense}><View style={styles.sectionHeader}><Text style={styles.senseTitle}>{sense.translation}</Text>{sense.isPrimary ? <Pill text={t('ml.detail.primary')} /> : null}</View><View style={styles.pills}>{sense.partOfSpeech ? <Pill text={sense.partOfSpeech} /> : null}<Pill warning={sense.needsReview} text={sense.needsReview ? t('ml.words.reviewNow') : reviewLabel(sense.reviewState, locale)} /></View><Text style={styles.muted}>{senseStats(sense, locale)}</Text>{senseLastUsedLabel(sense.lastUsedAt, locale) ? <Text style={styles.muted}>{senseLastUsedLabel(sense.lastUsedAt, locale)}</Text> : null}{sense.exampleSentence ? <Text style={styles.example}>“{sense.exampleSentence}”</Text> : null}</View>)}</View>
            {!senseOpen ? <ActionButton fullWidth icon={<TalkitoIcon name="plus" size={18} />} label={t('ml.detail.addMeaning')} onPress={() => { setSenseError(null); setSenseOpen(true); }} section="words" variant="outline" /> : <BottomSheet title={t('ml.detail.addMeaning')} busy={actions.senseSaving} onClose={() => { setSenseOpen(false); setSenseError(null); }}><View style={styles.addCard}><Text style={styles.muted}>{t('ml.detail.meaning')}</Text><TextInput accessibilityLabel={t('ml.detail.meaning')} autoFocus maxLength={200} onChangeText={setTranslation} placeholder={t('ml.detail.meaningExample')} placeholderTextColor={colors.subtle} style={styles.input} value={translation} /><Text style={styles.muted}>{t('ml.detail.partOfSpeech')}</Text><TextInput accessibilityLabel={t('ml.detail.partOfSpeechShort')} maxLength={60} onChangeText={setPartOfSpeech} placeholder={t('ml.detail.partOfSpeechExample')} placeholderTextColor={colors.subtle} style={styles.input} value={partOfSpeech} /><Text style={styles.muted}>{t('ml.detail.exampleSentence')}</Text><TextInput accessibilityLabel={t('ml.detail.exampleSentenceShort')} maxLength={300} multiline onChangeText={setExample} placeholder={t('ml.detail.exampleSentenceExample')} placeholderTextColor={colors.subtle} style={[styles.input, styles.multiline]} value={example} />{senseError ? <ErrorText text={senseError} /> : null}<View style={styles.actionRow}><ActionButton disabled={actions.senseSaving} label={t('common.cancel')} onPress={() => { setSenseOpen(false); setSenseError(null); }} section="words" style={styles.action} variant="outline" /><ActionButton busy={actions.senseSaving} busyLabel={t('ml.detail.saving')} disabled={!translation.trim()} label={t('ml.detail.saveMeaning')} onPress={() => void addSense()} section="words" style={styles.action} /></View></View></BottomSheet>}
            <View style={styles.tip}><TalkitoIcon name="target" size={40} /><View style={styles.flex}><Text style={styles.senseTitle}>{t('ml.detail.useWord', { word: data.word.displayText })}</Text><Text style={styles.muted}>{t('ml.detail.useWordDescription')}</Text></View></View>
            <ActionButton busy={practiceState.busyKey === 'word-practice'} busyLabel={t('ml.detail.preparing')} errorMessage={practiceState.error ?? undefined} fullWidth label={t('ml.detail.practiceWeak')} onPress={() => void practice()} />
          </> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <AppBottomNav active="words" />
    </SafeAreaView>
  );
}

function Metric({ value, label }: { value: number; label: string }) { return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.muted}>{label}</Text></View>; }
function Pill({ text, warning = false }: { text: string; warning?: boolean }) { return <Text style={[styles.pill, warning && styles.warningPill]}>{text}</Text>; }
function ErrorText({ text }: { text: string }) { return <Text style={styles.error}>{text}</Text>; }
function message(error: unknown, locale: import('@talkito/contracts').InterfaceLocale) { return error instanceof Error ? error.message : translateUi(locale, 'ml.common.actionFailed'); }
function strengthLabel(value: Word['strengthLevel'], locale: import('@talkito/contracts').InterfaceLocale) { const key = ({ new: 'ml.words.strengthNew', learning: 'ml.words.strengthLearning', consolidating: 'ml.words.strengthConsolidating', strong: 'ml.words.strengthStrong' } as const)[value]; return translateUi(locale, key); }
function senseStats(sense: Sense, locale: import('@talkito/contracts').InterfaceLocale) {
  const key = `ml.detail.stats.${sense.totalUses === 1 ? '1' : '0'}${sense.reviewStreak === 1 ? '1' : '0'}${sense.lapseCount === 1 ? '1' : '0'}` as const;
  const format = new Intl.NumberFormat(locale).format;
  return translateUi(locale, key, { uses: format(sense.totalUses), streak: format(sense.reviewStreak), lapses: format(sense.lapseCount) });
}
function reviewLabel(value: Sense['reviewState'], locale: import('@talkito/contracts').InterfaceLocale) { const key = ({ new: 'ml.detail.stateNew', learning: 'ml.detail.stateLearning', review: 'ml.detail.stateReview', difficult: 'ml.detail.stateDifficult', suspended: 'ml.detail.stateSuspended' } as const)[value]; return translateUi(locale, key); }

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, flex: { flex: 1 }, content: { padding: 22, paddingBottom: 35, gap: 18 }, muted: { color: colors.muted, lineHeight: 20 }, hero: { flexDirection: 'row', gap: 15, padding: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large }, icon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.wordsSoft }, warningIcon: { backgroundColor: colors.sunSoft }, title: { color: colors.text, fontSize: 30, fontWeight: '900' }, translation: { color: colors.wordsText, fontSize: 18, fontWeight: '800', marginTop: 3 }, pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginVertical: 9 }, pill: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 5, overflow: 'hidden', borderRadius: radii.pill, color: colors.wordsText, backgroundColor: colors.wordsSoft, fontSize: 12, fontWeight: '900' }, warningPill: { color: colors.warning, backgroundColor: colors.sunSoft }, metrics: { flexDirection: 'row', gap: 8 }, metric: { flex: 1, minHeight: 88, padding: 12, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium }, metricValue: { color: colors.text, fontSize: 25, fontWeight: '900' }, actionRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, action: { flex: 1 }, section: { gap: 10 }, sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, sectionTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, sense: { gap: 6, padding: 15, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.medium }, senseTitle: { color: colors.text, fontSize: 16, fontWeight: '900' }, example: { color: colors.text, lineHeight: 21, fontStyle: 'italic' }, addCard: { gap: 10, padding: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large }, input: { minHeight: 49, paddingHorizontal: 14, color: colors.text, fontSize: 15, backgroundColor: colors.background, borderWidth: 2, borderColor: colors.lineDeep, borderRadius: radii.medium }, multiline: { minHeight: 76, paddingTop: 13, textAlignVertical: 'top' }, tip: { flexDirection: 'row', gap: 12, padding: 16, backgroundColor: colors.brandSoft, borderRadius: radii.large }, error: { padding: 13, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small, fontWeight: '700' },
});
