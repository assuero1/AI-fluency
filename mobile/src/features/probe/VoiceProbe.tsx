import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import type { Session } from '@supabase/supabase-js';
import { AUDIO_RATES, DEFAULT_AUDIO_RATE, type AudioRate } from '@talkito/contracts';

import { getRecentFirstPlayingMetrics } from '@/audio/playback-metrics';
import { NativeMessageAudioPlayer } from '@/components/NativeMessageAudioPlayer';
import { playSynthesizedSpeech } from '@/api/speech';
import { audioCoordinator, type AudioCoordinatorState } from '@/audio/AudioCoordinator';
import { getSupabaseClient, hasSupabaseConfiguration } from '@/auth/client';
import { signOutLearningSession } from '@/auth/session-cleanup';
import { verifySecureSessionStorage } from '@/auth/session-storage';
import { initializePurchases } from '@/billing/purchases';
import { SpeechInput } from '@/speech/SpeechInput';

const languages = [
  { code: 'en', locale: 'en-US', label: 'English', sample: 'I would like to practice ordering coffee.' },
  { code: 'es', locale: 'es-ES', label: 'Español', sample: 'Quiero practicar una conversación en una cafetería.' },
  { code: 'ja', locale: 'ja-JP', label: '日本語', sample: 'コーヒーを注文する練習をしたいです。' },
  { code: 'zh', locale: 'zh-CN', label: '中文', sample: '我想练习在咖啡店点餐。' },
] as const;

type Language = (typeof languages)[number];

function segmentWords(text: string, locale: string) {
  if (!text.trim()) return [];
  try {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'word' });
    return Array.from(segmenter.segment(text), ({ segment, isWordLike }) => ({ segment, isWordLike }));
  } catch {
    return text.split(/(\s+|[.,!?。！？])/).filter(Boolean).map((segment) => ({
      segment,
      isWordLike: /[^\s.,!?。！？]/u.test(segment),
    }));
  }
}

export function VoiceProbe() {
  const [language, setLanguage] = useState<Language>(languages[0]);
  const [text, setText] = useState<string>(language.sample);
  const [selected, setSelected] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('Pronto para validar o cliente nativo.');
  const [rate, setRate] = useState<AudioRate>(DEFAULT_AUDIO_RATE);
  const [audio, setAudio] = useState<AudioCoordinatorState>({
    status: 'idle',
    currentTime: 0,
    duration: 0,
    rate: DEFAULT_AUDIO_RATE,
  });
  const segments = useMemo(() => segmentWords(text, language.locale), [language.locale, text]);

  useEffect(() => audioCoordinator.subscribe(setAudio), []);
  useEffect(() => {
    if (!hasSupabaseConfiguration()) return;
    const supabase = getSupabaseClient();
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => data.subscription.unsubscribe();
  }, []);

  function chooseLanguage(next: Language) {
    setLanguage(next);
    setText(next.sample);
    setSelected('');
  }

  async function signIn() {
    if (!hasSupabaseConfiguration()) {
      setNotice('Configure as variáveis públicas do Supabase no arquivo .env.local.');
      return;
    }
    setBusy('auth');
    try {
      const { error } = await getSupabaseClient().auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      setPassword('');
      setNotice('Sessão criada e armazenada no Keychain/Keystore.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Falha no login.');
    } finally {
      setBusy(null);
    }
  }

  async function signOut() {
    setBusy('auth');
    try {
      await signOutLearningSession();
      setNotice('Sessão e áudio local foram encerrados.');
    } finally {
      setBusy(null);
    }
  }

  async function playSpeech() {
    if (!session?.access_token) {
      setNotice('Entre com uma conta de QA para chamar o TTS autenticado.');
      return;
    }
    setBusy('tts');
    try {
      const played = await playSynthesizedSpeech({
        text,
        languageCode: language.code,
        accessToken: session.access_token,
        rate,
        ownerId: `voice-probe:${session.user.id}`,
      });
      setNotice(played
        ? 'Áudio gerado pelo backend e entregue ao player nativo.'
        : 'A reprodução foi interrompida antes de começar.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Falha no TTS.');
    } finally {
      setBusy(null);
    }
  }

  async function testStorage() {
    setBusy('storage');
    try {
      const result = await verifySecureSessionStorage();
      setNotice(
        result.matches
          ? `Armazenamento seguro validado com ${result.bytes} caracteres.`
          : 'O conteúdo recuperado não corresponde ao gravado.',
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Falha no armazenamento seguro.');
    } finally {
      setBusy(null);
    }
  }

  async function testPurchases() {
    setBusy('purchases');
    try {
      const result = await initializePurchases(session?.user.id);
      setNotice(
        result.status === 'ready'
          ? `RevenueCat inicializado no ${result.platform}.`
          : result.status === 'missing-key'
            ? `Defina a chave pública do RevenueCat para ${result.platform}.`
            : 'Compras só podem ser validadas no Android ou iOS.',
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Falha ao inicializar compras.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={{ padding: 16, gap: 12 }}><Text>Mecanismo preferido: {process.env.EXPO_PUBLIC_NATIVE_VOICE_QUEUE !== '0' ? 'fila nativa com arquivos locais' : 'player convencional'}</Text><Text>Compare início, passagem entre frases, pausa e velocidade. O status playing não mede o primeiro som acústico.</Text><NativeMessageAudioPlayer id="queue-proof" languageCode="en" showTranscript text="Hello, welcome to Talkito. Let's practice a little today. Tell me about your morning. What would you like to learn? We can take it one step at a time." /><Text selectable>{JSON.stringify(getRecentFirstPlayingMetrics().slice(-5), null, 2)}</Text></View>
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>PROVA TÉCNICA NATIVA</Text>
        <Text style={styles.title}>Talkito no seu celular</Text>
        <Text style={styles.subtitle}>Ditado, TTS, seleção de palavras, sessão segura e compras.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>1. Sessão de QA</Text>
        {session ? (
          <>
            <Text style={styles.success}>Conectado como {session.user.email ?? session.user.id}</Text>
            <ActionButton disabled={busy === 'auth'} label="Sair" onPress={() => void signOut()} secondary />
          </>
        ) : (
          <>
            <TextInput
              autoCapitalize="none"
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="Email de QA"
              style={styles.field}
              value={email}
            />
            <TextInput
              onChangeText={setPassword}
              placeholder="Senha"
              secureTextEntry
              style={styles.field}
              value={password}
            />
            <ActionButton disabled={busy === 'auth'} label="Entrar" onPress={() => void signIn()} />
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>2. Falar e ouvir</Text>
        <View style={styles.chips}>
          {languages.map((item) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: language.code === item.code }}
              key={item.code}
              onPress={() => chooseLanguage(item)}
              style={[styles.chip, language.code === item.code && styles.chipActive]}>
              <Text style={[styles.chipText, language.code === item.code && styles.chipTextActive]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        <SpeechInput locale={language.locale} onChangeText={setText} value={text} />
        <View style={styles.rateRow}>
          {AUDIO_RATES.map((value) => (
            <Pressable key={value} onPress={() => setRate(value)} style={[styles.rate, rate === value && styles.rateActive]}>
              <Text style={styles.rateText}>{value}×</Text>
            </Pressable>
          ))}
        </View>
        <ActionButton disabled={busy === 'tts' || !text.trim()} label="Gerar e reproduzir TTS" onPress={() => void playSpeech()} />
        <View style={styles.playerRow}>
          <ActionButton label={audio.status === 'playing' ? 'Pausar' : 'Continuar'} onPress={() => audio.status === 'playing' ? audioCoordinator.pause() : audioCoordinator.resume()} secondary />
          <ActionButton label="Repetir" onPress={() => void audioCoordinator.replay()} secondary />
        </View>
        <Text style={styles.meta}>Player: {audio.status} · {audio.currentTime.toFixed(1)}s / {audio.duration.toFixed(1)}s</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>3. Selecionar sem DOM</Text>
        <Text style={styles.help}>Toque em uma palavra ou segmento para testar a interação nativa.</Text>
        <View style={styles.wordWrap}>
          {segments.map((item, index) =>
            item.isWordLike ? (
              <Pressable key={`${index}-${item.segment}`} onPress={() => setSelected(item.segment)} style={styles.word}>
                <Text style={styles.wordText}>{item.segment}</Text>
              </Pressable>
            ) : (
              <Text key={`${index}-${item.segment}`} style={styles.separator}>{item.segment}</Text>
            ),
          )}
        </View>
        <Text style={styles.selection}>Selecionado: {selected || 'nenhum'}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>4. Infraestrutura nativa</Text>
        <ActionButton disabled={busy === 'storage'} label="Testar token grande no armazenamento seguro" onPress={() => void testStorage()} secondary />
        <ActionButton disabled={busy === 'purchases'} label="Inicializar SDK de compras" onPress={() => void testPurchases()} secondary />
      </View>

      <View accessibilityLiveRegion="polite" style={styles.notice}>
        {busy ? <ActivityIndicator color="#5B4CF0" /> : null}
        <Text style={styles.noticeText}>{notice}</Text>
      </View>
    </ScrollView>
  );
}

function ActionButton({
  disabled,
  label,
  onPress,
  secondary = false,
}: {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        secondary && styles.actionSecondary,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.actionText, secondary && styles.actionTextSecondary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18, paddingBottom: 48, gap: 16, backgroundColor: '#FFF8E8' },
  hero: { paddingTop: 30, paddingBottom: 8, gap: 6 },
  eyebrow: { color: '#5B4CF0', fontWeight: '900', letterSpacing: 1.5 },
  title: { color: '#342E2A', fontSize: 34, lineHeight: 38, fontWeight: '900' },
  subtitle: { color: '#6C625C', fontSize: 17, lineHeight: 24 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 24, padding: 18, gap: 12, borderWidth: 1, borderColor: '#E6DDCA' },
  cardTitle: { color: '#342E2A', fontSize: 20, fontWeight: '900' },
  help: { color: '#6C625C', lineHeight: 20 },
  field: { borderWidth: 1.5, borderColor: '#BDB3A4', borderRadius: 14, padding: 13, fontSize: 16, color: '#342E2A' },
  success: { color: '#237A57', fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1.5, borderColor: '#5B4CF0', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  chipActive: { backgroundColor: '#5B4CF0' },
  chipText: { color: '#5B4CF0', fontWeight: '800' },
  chipTextActive: { color: '#FFFFFF' },
  rateRow: { flexDirection: 'row', gap: 8 },
  rate: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#EEEAFD' },
  rateActive: { borderWidth: 2, borderColor: '#5B4CF0' },
  rateText: { color: '#342E2A', fontWeight: '800' },
  playerRow: { flexDirection: 'row', gap: 8 },
  meta: { color: '#6C625C', fontVariant: ['tabular-nums'] },
  wordWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 3 },
  word: { backgroundColor: '#FFF0B8', borderRadius: 8, paddingHorizontal: 5, paddingVertical: 4 },
  wordText: { color: '#342E2A', fontSize: 18, fontWeight: '700' },
  separator: { color: '#342E2A', fontSize: 18 },
  selection: { color: '#5B4CF0', fontWeight: '800' },
  action: { flex: 1, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 16, paddingHorizontal: 12, backgroundColor: '#F3A712' },
  actionSecondary: { backgroundColor: '#EEEAFD', borderWidth: 1, borderColor: '#D2CAF8' },
  actionText: { color: '#342E2A', fontWeight: '900', textAlign: 'center' },
  actionTextSecondary: { color: '#4B3FC7' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.78 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: '#EEEAFD', padding: 14, borderRadius: 16 },
  noticeText: { flex: 1, color: '#342E2A', lineHeight: 20, fontWeight: '600' },
});
