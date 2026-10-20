import { translateUi, type InterfaceLocale } from '@talkito/contracts';

export type ChatPreferences = { audioEnabled: boolean; transcriptEnabled: boolean };

export function resolveChatPreferences(profile: { audio_enabled?: boolean; transcript_enabled?: boolean } | null | undefined): ChatPreferences {
  return {
    audioEnabled: profile?.audio_enabled !== false,
    transcriptEnabled: profile?.transcript_enabled !== false,
  };
}

export function hiddenTranscriptLabel(role: 'assistant' | 'user', audioEnabled: boolean, locale: InterfaceLocale = 'pt-BR') {
  if (role === 'user') return translateUi(locale, 'chat.userMessage');
  return audioEnabled ? translateUi(locale, 'chat.aiAudioOnly') : translateUi(locale, 'ma.chat.aiReceived');
}
