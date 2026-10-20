import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import {ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { ActionButton } from '@/components/ActionButton';
import * as Linking from 'expo-linking';

import { Mascot, mascotArtwork } from '@/components/Mascot';
import { Field } from '@/components/Field';
import { getSupabaseClient } from '@/auth/client';
import { signInWithGoogle } from '@/auth/google';
import { type AuthMode, validateAuthForm } from '@/auth/form';
import { colors, radii } from '@/theme/tokens';

export function AuthScreen({ initialMode = 'login' }: { initialMode?: AuthMode }) {
  const { t, locale } = useUiLanguage();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [emailVisible, setEmailVisible] = useState(initialMode !== 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  async function submit() {
    if (pending || googlePending) return;
    const fields = validateAuthForm(mode, { name, email, password }, locale);
    if ('error' in fields) {
      setMessage({ tone: 'error', text: fields.error });
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const supabase = getSupabaseClient();
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: fields.email, password: fields.password! });
        if (error) throw new Error(t("auth.invalidCredentials"));
        return;
      }
      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({
          email: fields.email,
          password: fields.password!,
          options: { data: { name: fields.name } },
        });
        if (error) throw new Error(t("auth.signupFailed"));
        setMessage({ tone: 'success', text: t("auth.signupSuccess") });
        return;
      }
      const { error } = await supabase.auth.resetPasswordForEmail(fields.email, { redirectTo: Linking.createURL('reset-password') });
      if (error) throw new Error(t("auth.resetFailed"));
      setMessage({ tone: 'success', text: t("auth.resetSuccess") });
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : t("auth.continueFailed") });
    } finally {
      setPending(false);
    }
  }

  function changeMode(next: AuthMode) {
    if (pending || googlePending) return;
    setMode(next);
    setMessage(null);
  }

  async function submitGoogle() {
    if (pending || googlePending) return;
    setGooglePending(true);
    setMessage(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : t("auth.googleFailed") });
    } finally {
      setGooglePending(false);
    }
  }


  const copy = { login: { bubble: t("auth.learnQuestion"), tagline: t("auth.practiceLanguage") }, signup: { bubble: t("auth.letsLearn"), tagline: t("auth.startJourney") }, reset: { bubble: t("auth.noPanic"), tagline: t("auth.helpReturn") } }[mode];
  return (
    <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0} style={styles.screen}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        >
        <View style={styles.hero}>
          <View style={styles.mascotGroup}>
            <View style={styles.bubble}>
              <Text style={styles.bubbleText}>{copy.bubble}</Text>
              <View style={styles.bubblePointer} />
            </View>
            <Image accessibilityIgnoresInvertColors source={mascotArtwork} style={styles.mascot} />
          </View>
          <Image accessibilityLabel="Talkito" resizeMode="contain" source={require('../../../assets/images/logo-talkito.png')} style={styles.logo} />
          <Text style={styles.tagline}>{copy.tagline}</Text>
        </View>

        <View style={styles.card}>
          {mode === 'signup' && message?.tone === 'success' ? <View style={{ alignItems: 'center', gap: 16 }}><Mascot size={64} /><Text style={styles.cardTitle}>{t("auth.checkEmail")}</Text><Text style={styles.tagline}>{t("auth.instructionsSent", { email: email.trim() })}</Text><ActionButton fullWidth label={t("auth.backSignIn")} onPress={() => { setPassword(''); changeMode('login'); }} style={styles.submit} /></View> : <>
          {mode !== 'reset' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={googlePending ? t("auth.googleConnecting") : t("auth.googleContinue")}
              accessibilityState={{ disabled: pending || googlePending, busy: googlePending }}
              disabled={pending || googlePending}
              onPress={() => void submitGoogle()}
              testID="auth-google"
              style={({ pressed }) => [styles.googleButton, pressed && styles.googlePressed, (pending || googlePending) && styles.googleDisabled]}>
              {googlePending ? <ActivityIndicator size="small" color="#1F1F1F" /> : <Image accessible={false} source={require('../../../assets/images/google-g.png')} style={styles.googleIcon} />}
              <Text style={styles.googleLabel}>{googlePending ? t("auth.googleConnecting") : t("auth.googleContinue")}</Text>
            </Pressable>
          ) : null}
          {!emailVisible ? (
            <>
              <ActionButton variant="outline" fullWidth label={t('ma.auth.continueEmail')} disabled={pending || googlePending} onPress={() => { setEmailVisible(true); setMessage(null); }} testID="auth-email-option" />
              {message ? <Text accessibilityLiveRegion="polite" style={[styles.alert, message.tone === 'error' ? styles.error : styles.success]}>{message.text}</Text> : null}
            </>
          ) : <>
          <Text style={styles.cardTitle}>{mode === 'reset' ? t("auth.reset") : mode === 'signup' ? t("auth.signupEmail") : t("auth.loginEmail")}</Text>
          {mode === 'signup' ? <Field label={t("auth.name")} autoCapitalize="words" autoComplete="name" onChangeText={setName} placeholder={t("auth.yourName")} placeholderTextColor={colors.subtle} value={name} /> : null}
          <Field testID="auth-email" label={t("auth.email")} autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} onSubmitEditing={() => mode === 'reset' ? void submit() : undefined} placeholder={t("auth.email")} placeholderTextColor={colors.subtle} returnKeyType={mode === 'reset' ? 'send' : 'next'} value={email} />
          {mode !== 'reset' ? <Field testID="auth-password" label={t("auth.password")} password hint={mode === 'signup' ? t("auth.passwordHint") : undefined} autoCapitalize="none" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} onChangeText={setPassword} onSubmitEditing={() => void submit()} placeholder={t("auth.password")} placeholderTextColor={colors.subtle} returnKeyType="done" value={password} /> : null}

          {message ? <Text accessibilityLiveRegion="polite" style={[styles.alert, message.tone === 'error' ? styles.error : styles.success]}>{message.text}</Text> : null}
          <ActionButton busy={pending} busyLabel={t("auth.wait")} disabled={pending || googlePending} fullWidth label={mode === 'login' ? t("auth.login") : mode === 'signup' ? t("auth.signup") : t("auth.sendLink")} onPress={() => void submit()} style={styles.submit} testID="auth-submit" />
          <Pressable accessibilityRole="button" disabled={pending || googlePending} onPress={() => changeMode(mode === 'reset' ? 'login' : 'reset')} style={styles.linkButton}>
            <Text style={styles.link}>{mode === 'reset' ? t("auth.backLogin") : t("auth.forgot")}</Text>
          </Pressable>
          {mode !== 'reset' ? <Pressable accessibilityRole="button" disabled={pending || googlePending} onPress={() => changeMode(mode === 'login' ? 'signup' : 'login')} style={styles.linkButton}>
            <Text style={styles.link}>{mode === 'login' ? t("auth.noAccount") : t("auth.hasAccount")}</Text>
          </Pressable> : null}
          <Pressable accessibilityRole="button" disabled={pending || googlePending} onPress={() => { setEmailVisible(false); changeMode('login'); setPassword(''); }} style={styles.linkButton}>
            <Text style={styles.link}>{t("auth.backOptions")}</Text>
          </Pressable>
          </>}
          </>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 400, alignSelf: 'center', paddingHorizontal: 24, paddingVertical: 32, gap: 22 },
  hero: { alignItems: 'center' },
  mascotGroup: { alignItems: 'center' },
  mascot: { width: 100, height: 100, resizeMode: 'contain' },
  bubble: { zIndex: 1, marginBottom: -4, paddingHorizontal: 16, paddingVertical: 9, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  bubblePointer: { position: 'absolute', bottom: -7, right: 24, width: 11, height: 11, borderRightWidth: 2, borderBottomWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, transform: [{ rotate: '45deg' }] },
  bubbleText: { color: colors.text, fontSize: 14, fontWeight: '800' },
  logo: { width: 154, height: 40, marginTop: 8 },
  tagline: { color: colors.muted, fontSize: 16, fontWeight: '700', marginTop: 8, textAlign: 'center' },
  card: { gap: 14, padding: 20, borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, shadowColor: '#1F1910', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  cardTitle: { color: colors.text, fontSize: 22, fontWeight: '900', textAlign: 'center', marginBottom: 4 },
  googleButton: { minHeight: 52, paddingHorizontal: 12, paddingVertical: 12, gap: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#747775' },
  googlePressed: { opacity: 0.8 },
  googleDisabled: { opacity: 0.55 },
  googleIcon: { width: 20, height: 20, resizeMode: 'contain' },
  googleLabel: { fontSize: 16, color: '#1F1F1F', fontWeight: '500', flexShrink: 1, textAlign: 'center' },
  alert: { padding: 12, borderRadius: radii.small, fontWeight: '700', lineHeight: 20 },
  error: { color: colors.danger, backgroundColor: colors.dangerSoft },
  success: { color: colors.brandText, backgroundColor: colors.brandSoft },
  submit: { minHeight: 52 },
  linkButton: { minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.brandText, fontWeight: '800' },
});
