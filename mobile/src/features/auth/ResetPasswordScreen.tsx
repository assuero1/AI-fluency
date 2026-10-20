import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Field } from '@/components/Field';
import { AppText as Text } from '@/components/AppText';
import { ActionButton } from '@/components/ActionButton';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';

import { getSupabaseClient } from '@/auth/client';
import { parseRecoveryLink, validateNewPassword } from '@/auth/deep-links';
import { mascotArtwork } from '@/components/Mascot';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { colors, radii } from '@/theme/tokens';

type Status = 'establishing' | 'ready' | 'expired' | 'invalid' | 'saved';

export function ResetPasswordScreen() {
  const { t, locale } = useUiLanguage();
  const incomingUrl = Linking.useLinkingURL();
  const recovery = useMemo(() => parseRecoveryLink(incomingUrl), [incomingUrl]);
  const processedUrl = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>('establishing');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (incomingUrl) return;
    const timeout = setTimeout(() => setStatus('invalid'), 1_200);
    return () => clearTimeout(timeout);
  }, [incomingUrl]);

  useEffect(() => {
    if (!incomingUrl || processedUrl.current === incomingUrl) return;
    processedUrl.current = incomingUrl;
    let active = true;
    async function establishSession() {
      setError(null);
      if (recovery.type === 'expired') { if (active) setStatus('expired'); return; }
      if (recovery.type === 'invalid') { if (active) setStatus('invalid'); return; }
      if (active) setStatus('establishing');
      const supabase = getSupabaseClient();
      const result = recovery.type === 'recovery'
        ? await supabase.auth.setSession({ access_token: recovery.accessToken, refresh_token: recovery.refreshToken })
        : await supabase.auth.exchangeCodeForSession(recovery.code);
      if (!active) return;
      if (result.error) {
        const expired = /expired|invalid.*token|refresh token/i.test(result.error.message);
        setStatus(expired ? 'expired' : 'invalid');
        setError(expired ? null : t("auth.linkFailed"));
        return;
      }
      setStatus('ready');
    }
    void establishSession().catch(() => {
      if (active) { setStatus('invalid'); setError(t("auth.linkFailed")); }
    });
    return () => { active = false; };
  }, [incomingUrl, recovery, t]);

  async function savePassword() {
    const validation = validateNewPassword(password, confirmation, locale);
    if (validation) { setError(validation); return; }
    setPending(true); setError(null);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword(''); setConfirmation(''); setStatus('saved');
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : t("auth.passwordUpdateFailed"));
    } finally { setPending(false); }
  }

  const linkFailure = status === 'expired' || status === 'invalid';
  return (
    <KeyboardAvoidingView enabled={Platform.OS !== 'ios'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}>
      <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <View style={styles.mascotGroup}><View style={styles.bubble}><Text style={styles.bubbleText}>{status === 'ready' ? t("auth.almostThere") : status === 'saved' ? t("auth.allSet") : t("auth.noPanic")}</Text><View style={styles.bubblePointer} /></View><Image accessibilityIgnoresInvertColors source={mascotArtwork} style={[styles.mascot, styles.squareMascot]} /></View>
          <Image accessibilityLabel="Talkito" resizeMode="contain" source={require('../../../assets/images/logo-talkito.png')} style={styles.logo} />
          <Text style={styles.tagline}>{status === 'ready' ? t("auth.choosePassword") : status === 'saved' ? t("auth.passwordSecure") : t("auth.helpReturn")}</Text>
        </View>
        <View style={styles.card}>
          {status === 'establishing' ? <><ActivityIndicator color={colors.brand} size="large" /><Text style={styles.title}>{t("auth.validatingLink")}</Text><Text style={styles.body}>{t("auth.fewSeconds")}</Text></> : null}
          {linkFailure ? <><TalkitoIcon name="lock-gold" size={80} /><Text style={styles.title}>{status === 'expired' ? t("auth.linkExpired") : t("auth.linkInvalid")}</Text><Text style={styles.body}>{t("auth.requestRecovery")}</Text>{error ? <Text style={styles.error}>{error}</Text> : null}<ActionButton fullWidth label={t("auth.requestLink")} onPress={() => router.replace({ pathname: '/', params: { mode: 'reset' } })} /></> : null}
          {status === 'ready' ? <><TalkitoIcon name="key" size={42} /><Text style={styles.title}>{t("auth.createPassword")}</Text><Text style={styles.body}>{t("auth.passwordHint")}</Text><Field label={t("auth.newPassword")} password autoCapitalize="none" autoComplete="new-password" onChangeText={setPassword} placeholder={t("auth.newPassword")} placeholderTextColor={colors.subtle} value={password} /><Field label={t("auth.confirmPassword")} password autoCapitalize="none" autoComplete="new-password" onChangeText={setConfirmation} onSubmitEditing={() => void savePassword()} placeholder={t("auth.confirmPassword")} placeholderTextColor={colors.subtle} returnKeyType="done" value={confirmation} />{error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}<ActionButton busy={pending} busyLabel={t("auth.saving")} disabled={pending} fullWidth label={t("auth.savePassword")} onPress={() => void savePassword()} /></> : null}
          {status === 'saved' ? <><TalkitoIcon name="check-stamp" size={80} /><Text style={styles.title}>{t("auth.passwordUpdated")}</Text><Text accessibilityLiveRegion="polite" style={styles.body}>{t("auth.passwordActive")}</Text><ActionButton fullWidth label={t("auth.continueTalkito")} onPress={() => router.replace('/home')} /></> : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  squareMascot: { width: 142 },
  screen: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, width: '100%', maxWidth: 400, alignSelf: 'center', justifyContent: 'center', padding: 24, gap: 18 }, hero: { alignItems: 'center' }, mascotGroup: { alignItems: 'center' }, mascot: { width: 110, height: 142, resizeMode: 'contain' }, bubble: { zIndex: 1, marginBottom: -4, paddingHorizontal: 16, paddingVertical: 9, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line }, bubblePointer: { position: 'absolute', bottom: -7, left: '58%', width: 11, height: 11, borderRightWidth: 2, borderBottomWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, transform: [{ rotate: '45deg' }] }, bubbleText: { color: colors.text, fontSize: 14, fontWeight: '800' }, logo: { width: 178, height: 50, marginTop: 8 }, tagline: { color: colors.muted, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  card: { padding: 24, gap: 14, alignItems: 'center', borderRadius: radii.large, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line }, title: { color: colors.text, fontSize: 23, fontWeight: '900', textAlign: 'center' }, body: { color: colors.muted, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  input: { alignSelf: 'stretch', minHeight: 56, paddingHorizontal: 18, borderRadius: radii.medium, borderWidth: 2, borderColor: colors.line, color: colors.text, fontSize: 16, fontWeight: '700', backgroundColor: colors.surface }, error: { alignSelf: 'stretch', padding: 12, borderRadius: radii.small, color: colors.danger, backgroundColor: colors.dangerSoft, fontWeight: '700', lineHeight: 20 },
  
});
