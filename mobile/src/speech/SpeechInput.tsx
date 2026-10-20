import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors } from '@/theme/tokens';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
  type ExpoSpeechRecognitionErrorCode,
} from 'expo-speech-recognition';

import { audioCoordinator } from '@/audio/AudioCoordinator';
import { createSpeechRecognitionLifecycle, observeSpeechRestoration } from '@/speech/speech-recognition-lifecycle';
import { prepareSpeechRecognitionAudio } from './prepare-speech-recognition-audio';
import { createSpeechResultGate, invalidateSpeechRecognitionResults } from './speech-result-gate';
import { defaultSpeechLocale, resolveSpeechLocale } from './speech-locale';
import { createDictationTranscript, dictationOptions, DICTATION_PAUSE_MS } from './dictation';

type SpeechInputProps = {
  value: string;
  onChangeText: (value: string) => void;
  onSpeechUsed?: () => void;
  locale: string;
  disabled?: boolean;
  microphoneDisabled?: boolean;
  maxLength?: number;
  variant?: 'default' | 'composer' | 'review';
  placeholder?: string;
};

function messageForError(code: ExpoSpeechRecognitionErrorCode) {
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return 'Permissão negada. Você ainda pode digitar normalmente.';
  }
  if (code === 'no-speech') return 'Nenhuma fala foi detectada.';
  if (code === 'language-not-supported') return 'Este idioma não está disponível neste aparelho.';
  if (code === 'interrupted') return 'O ditado foi interrompido pelo sistema.';
  if (code === 'network') return 'O reconhecimento perdeu a conexão.';
  if (code === 'aborted') return null;
  return 'Não foi possível reconhecer sua fala.';
}

const speechRecognitionLifecycle = createSpeechRecognitionLifecycle(async () => {
  await audioCoordinator.finishRecognition();
});

export async function stopSpeechRecognition() {
  invalidateSpeechRecognitionResults();
  await speechRecognitionLifecycle.stop(() => ExpoSpeechRecognitionModule.abort());
}

export function SpeechInput({ value, onChangeText, onSpeechUsed, locale, disabled, microphoneDisabled, maxLength, variant = 'default', placeholder = 'Digite ou dite uma frase' }: SpeechInputProps) {
  const [recognizing, setRecognizing] = useState(false);
  const startingRef = useRef(false);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  function clearPauseTimer() {
    if (pauseTimerRef.current) clearTimeout(pauseTimerRef.current);
    pauseTimerRef.current = null;
  }
  const [error, setError] = useState<string | null>(null);
  const [transcriptRef] = useState(createDictationTranscript);
  const [resultGate] = useState(createSpeechResultGate);

  useSpeechRecognitionEvent('start', () => {
    if (resultGate.acceptsResult()) setRecognizing(true);
  });
  useSpeechRecognitionEvent('speechstart', clearPauseTimer);
  useSpeechRecognitionEvent('speechend', () => {
    if (!resultGate.acceptsResult() || Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    clearPauseTimer();
    pauseTimerRef.current = setTimeout(() => {
      if (resultGate.acceptsResult()) ExpoSpeechRecognitionModule.stop();
    }, DICTATION_PAUSE_MS);
  });
  useSpeechRecognitionEvent('end', () => {
    clearPauseTimer();
    setRecognizing(false);
    if (!resultGate.acceptsResult()) return;
    resultGate.invalidate();
    observeSpeechRestoration(speechRecognitionLifecycle.finish(), () => setError('Não foi possível restaurar o áudio após o ditado.'));
  });
  useSpeechRecognitionEvent('result', (event) => {
    if (!resultGate.acceptsResult()) return;
    const transcript = event.results[0]?.transcript?.trim();
    if (!transcript) return;
    onSpeechUsed?.();
    const text = transcriptRef.result(transcript, event.isFinal);
    onChangeText(maxLength ? text.slice(0, maxLength) : text);
  });
  useSpeechRecognitionEvent('error', (event) => {
    if (!resultGate.acceptsResult()) return;
    clearPauseTimer();
    resultGate.invalidate();
    setRecognizing(false);
    setError(messageForError(event.error));
    observeSpeechRestoration(speechRecognitionLifecycle.finish(), () => setError('Não foi possível restaurar o áudio após o ditado.'));
  });

  useEffect(
    () => () => {
      clearPauseTimer();
      if (resultGate.acceptsResult()) observeSpeechRestoration(stopSpeechRecognition(), () => {});
    },
    [resultGate],
  );

  async function toggleRecognition() {
    setError(null);
    if (recognizing) {
      clearPauseTimer();
      ExpoSpeechRecognitionModule.stop();
      return;
    }

    if (startingRef.current) return;
    startingRef.current = true;
    speechRecognitionLifecycle.begin();
    resultGate.begin();
    try {
      const currentPermission = await ExpoSpeechRecognitionModule.getPermissionsAsync();
      const permission = currentPermission.granted ? currentPermission : await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        resultGate.invalidate();
        setError('Permissão negada. Você ainda pode digitar normalmente.');
        observeSpeechRestoration(speechRecognitionLifecycle.finish(), () => setError('Não foi possível restaurar o áudio após o ditado.'));
        return;
      }

      if (!resultGate.acceptsResult()) return;
      await prepareSpeechRecognitionAudio();
      let recognitionLocale = defaultSpeechLocale(locale);
      if (Platform.OS === 'ios') {
        const { locales } = await ExpoSpeechRecognitionModule.getSupportedLocales({});
        const supportedLocale = resolveSpeechLocale(locale, locales);
        if (!supportedLocale) {
          resultGate.invalidate();
          setError(messageForError('language-not-supported'));
          observeSpeechRestoration(speechRecognitionLifecycle.finish(), () => setError('Não foi possível restaurar o áudio após o ditado.'));
          return;
        }
        recognitionLocale = supportedLocale;
      }
      let installedLocales: string[] = [];
      const androidVersion = Platform.OS === 'android' ? Number(Platform.Version) : 0;
      if (Platform.OS === 'android' && androidVersion >= 33 && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
        try {
          installedLocales = (await ExpoSpeechRecognitionModule.getSupportedLocales({})).installedLocales;
        } catch { /* Keep network dictation available when capability lookup fails. */ }
      }
      if (!resultGate.acceptsResult()) return;
      transcriptRef.begin(value);
      ExpoSpeechRecognitionModule.start(dictationOptions(recognitionLocale, Platform.OS, androidVersion, installedLocales));
    } catch {
      resultGate.invalidate();
      setRecognizing(false);
      setError('Não foi possível iniciar o ditado. Você ainda pode digitar normalmente.');
      observeSpeechRestoration(speechRecognitionLifecycle.finish(), () => setError('Não foi possível restaurar o áudio após o ditado.'));
    } finally {
      startingRef.current = false;
    }
  }

  return (
    <View style={[styles.group, variant !== 'default' && styles.composerGroup, variant === 'review' && styles.reviewGroup]}>
      {variant !== 'default' ? (
        <Pressable accessibilityLabel={recognizing ? 'Parar transcrição' : variant === 'review' ? 'Falar resposta' : 'Falar mensagem'} accessibilityRole="button" disabled={disabled || microphoneDisabled} onPress={() => void toggleRecognition()} style={[styles.micButton, variant === 'review' && styles.reviewMic, recognizing && styles.micActive]}>
          <TalkitoIcon name={recognizing ? 'mic-off' : 'microphone'} size={recognizing ? 24 : 30} />
        </Pressable>
      ) : null}
      <TextInput
        accessibilityLabel="Texto para praticar"
        editable={!disabled}
        multiline
        maxLength={maxLength}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={[styles.input, variant !== 'default' && styles.composerInput, variant === 'review' && styles.reviewInput]}
        value={value}
      />
      {variant === 'default' ? <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || microphoneDisabled, selected: recognizing }}
        disabled={disabled || microphoneDisabled}
        onPress={() => void toggleRecognition()}
        style={({ pressed }) => [styles.button, recognizing && styles.buttonActive, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>{recognizing ? 'Parar ditado' : 'Iniciar ditado'}</Text>
      </Pressable> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 10 },
  composerGroup: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    minHeight: 112,
    borderWidth: 2,
    borderColor: colors.lineDeep,
    borderRadius: 18,
    padding: 14,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 17,
    textAlignVertical: 'top',
  },
  button: { backgroundColor: colors.words, padding: 14, borderRadius: 16, alignItems: 'center' },
  buttonActive: { backgroundColor: colors.danger },
  buttonText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  composerInput: { flex: 1, minHeight: 48, maxHeight: 112, paddingVertical: 12, borderWidth: 1.5, borderColor: colors.lineDeep, borderRadius: 18, fontSize: 16 },
  reviewMic: { width: 54, height: 54, borderRadius: 27 },
  reviewGroup: { flex: 0, flexDirection: 'row-reverse', alignItems: 'center' },
  reviewInput: { borderWidth: 0, borderBottomWidth: 2, borderColor: colors.words, borderRadius: 0, paddingHorizontal: 0, backgroundColor: 'transparent', fontSize: 24, lineHeight: 32, minHeight: 62, maxHeight: 62, paddingVertical: 10 },
  micButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.brandSoft },
  micActive: { backgroundColor: colors.dangerSoft },
  pressed: { opacity: 0.78 },
  error: { color: colors.danger, fontWeight: '600' },
});
