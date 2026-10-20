import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { ActionButton } from '@/components/ActionButton';
import { AppBottomNav } from '@/components/AppBottomNav';
import { conversadorArtwork } from '@/components/Mascot';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { ConversationSetupModal } from '@/features/home/ConversationSetupModal';
import { createConversationStartController, createSingleFlightAction, type ConfirmedConversationStart, type ConversationStartDraft, type TopicSuggestion } from '@/features/home/contract';
import { colors, radii } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

export function ConversationStartScreen({ initialTopic = '' }: { initialTopic?: string }) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const query = useQuery({ ...learningQueryOptions(scope, learningKeys.home, ({ signal }) => apiRequest<{ home?: { profile?: { languageName: string; level: string }; suggestions: TopicSuggestion[]; words?: { availablePracticeWords: number } } }>('/api/mobile/home', { signal })) });
  const [topic, setTopic] = useState(initialTopic);
  const [selectedSuggestion, setSelectedSuggestion] = useState<TopicSuggestion | null>(null);
  const [draft, setDraft] = useState<ConversationStartDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suggestionFlight = useRef(createSingleFlightAction()).current;
  const controller = useRef(createConversationStartController()).current;
  const profile = query.data?.home?.profile;

  async function suggest() {
    await suggestionFlight.run(async () => {
    setSuggesting(true); setError(null);
    try {
      const result = await apiRequest<{ suggestion: TopicSuggestion }>('/api/topics/suggest', { method: 'POST' });
      setSelectedSuggestion(result.suggestion); setTopic(result.suggestion.title);
    } catch (e) { setError(e instanceof Error ? e.message : t('ma.chatStart.suggestError')); }
    finally { setSuggesting(false); }
    });
  }
  async function start(input: ConfirmedConversationStart) {
    await controller.start(async () => {
      setBusy(true); setError(null);
      try {
        const result = await apiRequest<{ conversation: { id: string } }>('/api/conversations/start', { method: 'POST', body: JSON.stringify({ ...input, vocabularyModel: 'surface-v1', vocabularyPolicy: 'word-count-new-only-v1' }) });
        setDraft(null);
        router.replace({ pathname: '/chat', params: { conversationId: result.conversation.id } });
      } catch (e) { setError(e instanceof Error ? e.message : t('ma.chatStart.startError')); }
      finally { setBusy(false); }
    });
  }
  return <SafeAreaView edges={['top']} style={styles.safe}>
    <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <ScreenHeader title={t('ma.chatStart.title')} subtitle={profile ? `${profile.languageName} · ${profile.level}` : t('ma.chatStart.oneAtTime')} />
        <View style={styles.welcome}>
          <View style={styles.artworkFrame}>
            <Image accessibilityLabel={t('ma.chatStart.mascot')} resizeMode="contain" source={conversadorArtwork} style={styles.greetingArtwork} />
          </View>
          <View style={styles.welcomeCopy}>
            <Text style={styles.eyebrow}>{t('ma.chatStart.companion')}</Text>
            <Text style={styles.title}>{t('ma.chatStart.question')}</Text>
            <Text style={styles.body}>{t('ma.chatStart.description')}</Text>
          </View>
        </View>
        <View style={styles.card}><Text style={styles.label}>{t('ma.chatStart.topic')}</Text><TextInput accessibilityLabel={t('ma.chatStart.topic')} maxLength={120} onChangeText={(value) => { setTopic(value); setSelectedSuggestion(null); }} placeholder={t('ma.chatStart.placeholder')} placeholderTextColor={colors.muted} style={styles.input} value={topic} />
          <ActionButton disabled={!topic.trim() || busy || suggesting} fullWidth label={t('ma.chatStart.beginTopic')} onPress={() => { setError(null); setDraft(selectedSuggestion ? { title: topic.trim(), mode: 'suggested_topic', topicId: selectedSuggestion.id, source: selectedSuggestion.source ?? 'ai_suggested', reason: selectedSuggestion.reason } : { title: topic.trim(), mode: 'custom_topic', source: 'user_custom' }); }} />
          <ActionButton busy={suggesting} busyLabel={t('ma.chatStart.thinking')} disabled={busy} fullWidth label={t('ma.chatStart.suggest')} onPress={() => void suggest()} variant="outline" />
        </View>
        {query.error ? <Text accessibilityRole="alert" style={styles.error}>{t('ma.chatStart.loadError')}</Text> : null}
        {error && !draft ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" onPress={() => { setError(null); setDraft({ title: t('ma.chatStart.freeTitle'), mode: 'free_conversation' }); }} style={styles.free}><TalkitoIcon name="listening-bubble" size={48} /><View style={styles.flex}><Text style={styles.label}>{t('ma.chatStart.justTalk')}</Text><Text style={styles.body}>{t('ma.chatStart.freeDescription')}</Text></View><TalkitoIcon name="chevron-right" color={colors.brand} size={20} /></Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
    <AppBottomNav active="chat" />
    {draft ? <ConversationSetupModal availablePracticeWords={query.data?.home?.words?.availablePracticeWords ?? 0} busy={busy} draft={draft} error={error} onCancel={() => { if (controller.canCancel()) setDraft(null); }} onConfirm={(input) => void start(input)} /> : null}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 36, gap: 24 },
  welcome: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  artworkFrame: { width: 94, height: 122, alignItems: 'center', justifyContent: 'center' },
  greetingArtwork: { width: 122, height: 122 },
  welcomeCopy: { flex: 1 },
  eyebrow: { color: colors.brandText, fontSize: 10, letterSpacing: 1.3, marginBottom: 7 },
  title: { color: colors.text, fontSize: 25, lineHeight: 31, fontWeight: '700' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: 4 },
  card: { padding: 18, gap: 12, borderWidth: 1, borderColor: colors.line, borderRadius: radii.large, backgroundColor: colors.surface },
  label: { color: colors.text, fontSize: 16, fontWeight: '600' },
  input: { minHeight: 54, padding: 14, borderRadius: 12, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.line, fontFamily: fontFamilies.medium, color: colors.text, fontSize: 16 },
  free: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, backgroundColor: colors.brandSoft },
  error: { color: colors.dangerText, lineHeight: 21 },
});
