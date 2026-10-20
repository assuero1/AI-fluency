import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { type AudioRate } from '@talkito/contracts';
import { BottomSheet } from './BottomSheet';
import { colors, radii } from '@/theme/tokens';
import { AUDIO_SPEED_OPTIONS } from './audio-speed-options';
type Props = { value: AudioRate; onChange: (rate: AudioRate) => void };
export function AudioSpeedControl({ value, onChange }: Props) {
  const { t, locale } = useUiLanguage();
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityLabel={t('ma.audio.speedAccessible', { rate: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value) })} accessibilityRole="button" onPress={() => setOpen(true)} style={styles.trigger}><Text style={styles.label}>{new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)}×</Text></Pressable>
    {open ? <BottomSheet title={t('ma.audio.speedTitle')} onClose={() => setOpen(false)}><View accessibilityRole="radiogroup" accessibilityLabel={t('ma.chat.audioSpeed')} style={styles.options}>{AUDIO_SPEED_OPTIONS.map(({ rate }) => { const label = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(rate)}× · ${t(rate === 0.75 ? 'ma.audio.speedSlow' : rate === 0.85 ? 'ma.audio.speedLearning' : 'ma.audio.speedNormal')}`; return <Pressable key={rate} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: value === rate }} onPress={() => { onChange(rate); setOpen(false); }} style={[styles.option, value === rate && styles.selectedOption]}><Text style={styles.label}>{label}{value === rate ? ` · ${t('ma.audio.selected')}` : ''}</Text></Pressable>; })}</View></BottomSheet> : null}
  </>;
}
const styles = StyleSheet.create({ trigger: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: radii.pill, backgroundColor: colors.chatSoft }, options: { gap: 10 }, option: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1, borderColor: colors.line, borderRadius: radii.small }, selectedOption: { borderColor: colors.chat, backgroundColor: colors.chatSoft }, label: { color: colors.chatText, fontSize: 13, fontWeight: '600' } });
