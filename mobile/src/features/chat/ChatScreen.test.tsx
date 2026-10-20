import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const featureDirectory = decodeURIComponent(new URL('.', import.meta.url).pathname).replace(/\/$/, '');
const source = (file: string) => readFileSync(`${featureDirectory}/${file}`, 'utf8');

describe('ChatScreen structural integration contract', () => {
  it('routes header, system Back/gesture and terminal actions through one exit controller', () => {
    const chat = source('ChatScreen.tsx');
    expect(chat).toContain('useChatExit');
    expect(chat).toContain('usePreventRemove');
    expect(chat).toContain('chatExit.leave');
    expect(chat).toContain('<ChatExitDialog');
    expect(chat).not.toContain('Alert.alert');
    expect(chat).toContain('needsReconciliation');
    expect(chat).toContain('ma.chat.verify');
  });

  it('shows only the reference topic and teacher actions', () => {
    const chat = source('ChatScreen.tsx');
    expect(chat).toContain('ma.chat.changeTopic');
    expect(chat).toContain('ma.chat.openTeacher');
    expect(chat).not.toContain('Explicar melhor');
    expect(chat).not.toContain('Repetir mais simples');
    expect(chat).not.toContain('Aumentar desafio');
  });

  it('shows translation directly in both chat bubbles and keeps copying corrections', () => {
    const chat = source('ChatScreen.tsx');
    const actions = source('MessageActions.tsx');
    const selectable = source('SelectableMessage.tsx');
    expect(chat).toContain('renderAssistantTranslation');
    expect(chat.match(/copyEnabled={false}/g)?.length).toBe(2);
    expect(selectable).toContain('{renderTools?.()}');
    expect(selectable).not.toContain('Traduzir e copiar');
    expect(chat).toContain('<ChatCorrection');
    expect(source('ChatCorrection.tsx')).toContain("label={t('chat.copyCorrection')}");
    expect(actions).toContain("from 'expo-clipboard'");
    expect(actions).toContain('setStringAsync');
    expect(actions).not.toContain('Share.share');
  });

  it('shows playback controls without a secondary audio menu', () => {
    const player = source('../../components/NativeMessageAudioPlayer.tsx');
    expect(player).toContain('<AudioSpeedControl');
    expect(player).toContain('name="skip-back"');
    expect(player).toContain('name="skip-forward"');
    expect(player).not.toContain('Mais controles de áudio');
  });

  it('caps the checked selection context', () => {
    const selection = source('selection-contract.ts');
    expect(selection).toContain('cleanContext.includes(cleanSelection)');
    expect(selection).toContain('.slice(0, 300)');
    expect(selection).toContain('.slice(0, 900)');
  });

  it('coordinates teacher cancellation and persistent achievement recovery with terminal exit', () => {
    const chat = source('ChatScreen.tsx');
    const teacher = source('TeacherPanel.tsx');
    expect(chat).toContain('prepareTerminal');
    expect(chat).toContain('recoverFinishResult');
    expect(chat).toContain('/api/achievements');
    expect(teacher).toContain('cancelAndWait');
    expect(teacher).toContain('onRequestClose={closeIfIdle}');
  });

  it('awaits dictation cleanup and transports cleanup failures across terminal navigation', () => {
    const chat = source('ChatScreen.tsx');
    const speech = source('../../speech/SpeechInput.tsx');
    const exit = source('useChatExit.ts');
    const home = source('../home/HomeScreen.tsx');
    const summary = source('../summary/SummaryScreen.tsx');
    expect(chat).toContain("family: 'dictation'");
    expect(chat).toContain('runTerminalCleanup');
    expect(speech).toContain('export async function stopSpeechRecognition()');
    expect(speech).toContain('await audioCoordinator.finishRecognition()');
    expect(exit).toContain('cleanupNotice: TERMINAL_CLEANUP_NOTICE');
    expect(home).toContain('routeParams.cleanupNotice');
    expect(summary).toContain('params.cleanupNotice');
  });

  it('stops dictation before persisting or sending a chat message', () => {
    const chat = source('ChatScreen.tsx');
    const send = chat.slice(chat.indexOf('async function send('), chat.indexOf('function openTeacher('));
    const stop = send.indexOf('await stopSpeechRecognition()');
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(send.indexOf('await savePendingChatMessage'));
    expect(stop).toBeLessThan(send.indexOf('await apiRequest'));
  });
});
