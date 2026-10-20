import { useEffect, useState } from 'react';
import { PixelRatio, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { Mascot } from '@/components/Mascot';
import { Field } from '@/components/Field';
import { ActionButton } from '@/components/ActionButton';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { LanguageFlag } from '@/components/LanguageFlag';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  TalkitoIcon,
  type TalkitoActionIconName,
  type TalkitoPngIconName,
} from '@/components/TalkitoIcon';
import { colors, radii, spacing, typeScale } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';
import { onboardingLanguages } from '@/features/onboarding/form';

const pngIcons: readonly TalkitoPngIconName[] = [
  'streak-flame', 'trophy', 'target', 'lightbulb', 'brain', 'lightning',
  'party-popper', 'teacher-chameleon', 'microphone', 'listening-bubble',
  'calendar-desk', 'clock-timer', 'travel-suitcase', 'remote-laptop',
  'growth-stairs', 'badge-essential', 'badge-native', 'badge-power',
  'check-stamp', 'alert-badge', 'lock-gold', 'chameleon-standing',
  'book-open', 'speech-bubble', 'bot-chameleon', 'user-round', 'users', 'sparkles',
];

const actionIcons: readonly TalkitoActionIconName[] = [
  'chevron-left', 'chevron-right', 'chevron-down', 'arrow-right', 'play', 'pause',
  'volume', 'skip-back', 'skip-forward', 'rotate-ccw', 'send', 'close-x', 'search',
  'copy', 'trash', 'bell', 'key', 'server', 'log-out', 'languages', 'wifi-off',
  'plus', 'info', 'shield-alert', 'download', 'mic-off', 'shuffle', 'refresh',
  'loader', 'edit', 'layers', 'home', 'check',
];

const largeIllustrations = new Set<TalkitoPngIconName>([
  'trophy', 'teacher-chameleon', 'microphone', 'calendar-desk',
  'travel-suitcase', 'remote-laptop', 'chameleon-standing', 'book-open', 'bot-chameleon',
]);

const fontSamples = [
  ['400 Regular', fontFamilies.regular],
  ['500 Medium', fontFamilies.medium],
  ['600 Semibold', fontFamilies.semibold],
  ['700 Bold', fontFamilies.bold],
  ['800 ExtraBold', fontFamilies.extrabold],
  ['900 Black', fontFamilies.black],
] as const;

export function VisualFoundationGallery() {
  const [dialogVisible, setDialogVisible] = useState(false);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [notice, setNotice] = useState('Nenhuma ação executada.');
  const fontScale = PixelRatio.getFontScale();

  useEffect(() => {
    if (!overlayVisible) return;
    const timer = setTimeout(() => setOverlayVisible(false), 1800);
    return () => clearTimeout(timer);
  }, [overlayVisible]);

  function confirmDialog() {
    setDialogBusy(true);
    setTimeout(() => {
      setDialogBusy(false);
      setDialogVisible(false);
      setNotice('Confirmação concluída na galeria.');
    }, 900);
  }

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 16 }}><Mascot size={80} variant="full" /><Text>Talkito mobile · nova identidade</Text><Field label="Tema da conversa" placeholder="Viagens, trabalho, meu dia…" /><Field label="Senha" password hint="Mostrar e ocultar mantém o campo acessível." /><ActionButton label="Vamos conversar" onPress={() => setNotice('Botão principal verificado.')} /></View>
        <ScreenHeader
          streak={12}
          subtitle="Componentes comuns derivados da referência web congelada."
          title="Fundação visual"
        />

        <GallerySection title="Bandeiras e áudio">
          <View style={styles.iconGrid}>{onboardingLanguages.map((language) => <View accessibilityLabel={`${language.title}: bandeira`} key={language.code} style={styles.iconCell}><LanguageFlag code={language.code} size={44} /><Text style={styles.iconLabel}>{language.title}</Text></View>)}</View>
          <View style={styles.iconGrid}><IconCell name="volume" /></View>
        </GallerySection>

        <GallerySection title="Nunito 400–900">
          <Text allowFontScaling style={styles.meta}>Escala de fonte nativa atual: {fontScale.toFixed(2)}×. Aumente a fonte do sistema e volte a esta rota para conferir wrapping e clipping.</Text>
          {fontSamples.map(([label, family]) => <Text allowFontScaling key={label} style={[styles.fontSample, { fontFamily: family }]}>{label} · Talkito aprende com contexto</Text>)}
        </GallerySection>

        <GallerySection title="Botões e estados">
          <Text allowFontScaling style={styles.meta}>Pressione e segure o primeiro botão para inspecionar o estado pressionado. Navegação por teclado mostra o foco real.</Text>
          <ActionButton fullWidth icon={<TalkitoIcon name="arrow-right" size={20} />} label="Ação principal" onPress={() => setNotice('Ação principal pressionada.')} />
          <ActionButton fullWidth label="Ação tonal" onPress={() => setNotice('Ação tonal pressionada.')} section="chat" variant="outline" />
          <ActionButton fullWidth label="Ação escura" onPress={() => setNotice('Ação escura pressionada.')} variant="dark" />
          <ActionButton fullWidth icon={<TalkitoIcon name="trash" size={20} />} label="Ação destrutiva" onPress={() => setNotice('Ação destrutiva pressionada.')} variant="danger" />
          <ActionButton disabled fullWidth label="Ação desabilitada" onPress={() => undefined} />
          <ActionButton busy busyLabel="Salvando..." fullWidth label="Salvar" onPress={() => undefined} />
          <ActionButton errorMessage="Não foi possível concluir. Tente novamente." fullWidth label="Ação com erro" onPress={() => undefined} />
          <Text accessibilityLiveRegion="polite" allowFontScaling style={styles.notice}>{notice}</Text>
        </GallerySection>

        <GallerySection title="Diálogo e carregamento">
          <ActionButton fullWidth label="Abrir confirmação" onPress={() => setDialogVisible(true)} section="words" variant="outline" />
          <ActionButton fullWidth label="Mostrar loading overlay" onPress={() => setOverlayVisible(true)} section="chat" />
          <LoadingState accessibilityLabel="Carregando amostra inline" note="Sincronizando sua prática" section="progress" title="Preparando..." variant="inline" />
        </GallerySection>

        <GallerySection title="Estados vazios">
          <EmptyState description="As palavras salvas vão aparecer aqui." talkitoIcon="book-open" title="Nenhuma palavra ainda">
            <ActionButton fullWidth label="Começar uma conversa" onPress={() => setNotice('CTA do estado vazio pressionado.')} section="words" />
          </EmptyState>
          <EmptyState centered description="Confira sua conexão e tente novamente." talkitoIcon="wifi-off" title="Sem conexão" tone="warning" />
        </GallerySection>

        <GallerySection title={`Ícones ilustrados (${pngIcons.length})`}>
          <View style={styles.iconGrid}>{pngIcons.map((name) => <IconCell illustrated key={name} name={name} />)}</View>
        </GallerySection>

        <GallerySection title={`Ícones de ação (${actionIcons.length})`}>
          <View style={styles.iconGrid}>{actionIcons.map((name) => <IconCell key={name} name={name} />)}</View>
        </GallerySection>
      </ScrollView>

      <ConfirmDialog
        busy={dialogBusy}
        cancelLabel="Continuar treino"
        confirmLabel="Abandonar treino"
        description="O treino será encerrado por completo e não poderá ser retomado. Os dados já salvos serão preservados."
        icon="log-out"
        onCancel={() => setDialogVisible(false)}
        onConfirm={confirmDialog}
        section="words"
        title="Abandonar este treino?"
        visible={dialogVisible}
      />
      {overlayVisible ? <LoadingState accessibilityLabel="Preparando resumo" note="Isso leva só um instante." section="chat" title="Preparando seu resumo..." variant="overlay" /> : null}
    </>
  );
}

function GallerySection({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={styles.section}><Text accessibilityRole="header" allowFontScaling style={styles.sectionTitle}>{title}</Text>{children}</View>;
}

function IconCell({ name, illustrated = false }: { name: TalkitoPngIconName | TalkitoActionIconName; illustrated?: boolean }) {
  const iconSize = illustrated ? largeIllustrations.has(name as TalkitoPngIconName) ? 96 : 80 : name === 'loader' ? 44 : 36;
  return (
    <View accessibilityLabel={name} style={[styles.iconCell, illustrated && styles.illustratedCell]}>
      <TalkitoIcon name={name} size={iconSize} />
      <Text accessibilityElementsHidden allowFontScaling style={styles.iconLabel}>{name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[6], paddingBottom: spacing[10], gap: spacing[6], backgroundColor: colors.background },
  section: { gap: spacing[3], padding: spacing[5], borderRadius: radii.large, borderWidth: 1, borderColor: colors.lineSoft, backgroundColor: colors.surface, shadowColor: '#1F1910', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.06, shadowRadius: 18, elevation: 2 },
  sectionTitle: { color: colors.text, fontFamily: fontFamilies.extrabold, fontSize: typeScale.sectionTitle, lineHeight: 26 },
  meta: { color: colors.muted, fontFamily: fontFamilies.medium, fontSize: typeScale.meta, lineHeight: 20 },
  fontSample: { color: colors.text, fontSize: typeScale.body, lineHeight: 24 },
  notice: { color: colors.info, fontFamily: fontFamilies.bold, fontSize: typeScale.meta, lineHeight: 20 },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  iconCell: { width: 92, minHeight: 82, alignItems: 'center', justifyContent: 'center', gap: spacing[2], padding: spacing[2], borderRadius: radii.small, backgroundColor: colors.surface2 },
  illustratedCell: { width: 128, minHeight: 132 },
  iconLabel: { color: colors.muted, fontFamily: fontFamilies.semibold, fontSize: 10, lineHeight: 13, textAlign: 'center' },
});
