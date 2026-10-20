import {
  activeIndexAtTime,
  alignWords,
  hasUsableAlignment,
  skipAlignedIndex,
  splitIntoSentences,
  tokenizeForCaptions,
  type AlignedToken,
  type AudioRate,
  type WordTimestamp,
} from '@talkito/contracts';

export type AudioVisualState = {
  status: 'idle' | 'loading' | 'playing' | 'buffering' | 'paused' | 'ended' | 'error';
  sentenceIndex: number;
  currentTime: number;
  duration: number;
  rate: AudioRate;
  words: WordTimestamp[];
  error?: string;
};

export type AudioTranscriptToken = AlignedToken & { active: boolean };
export type AudioTranscriptLine = { text: string; active: boolean; tokens?: AudioTranscriptToken[] };
export type AudioTranscriptModel = {
  activeTokenIndex: number;
  hasWordTiming: boolean;
  lines: AudioTranscriptLine[];
};

function isActiveStatus(status: AudioVisualState['status']) {
  return status === 'loading' || status === 'buffering' || status === 'playing' || status === 'paused';
}

function usableAlignment(text: string, state: AudioVisualState): AlignedToken[] {
  if (!state.words.length) return [];
  // Duração desconhecida (0/NaN até a fila nativa carregar o track) não invalida
  // o alinhamento — o web trata duração desconhecida como sem limite superior.
  const duration = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : Infinity;
  const aligned = alignWords(tokenizeForCaptions(text), state.words);
  return hasUsableAlignment(aligned, duration) ? aligned : [];
}

export function createAudioTranscriptModel(text: string, state: AudioVisualState): AudioTranscriptModel {
  const sentences = splitIntoSentences(text);
  const currentSentence = sentences[state.sentenceIndex] ?? '';
  const aligned = usableAlignment(currentSentence, state);
  const hasWordTiming = aligned.length > 0;
  const activeTokenIndex = hasWordTiming ? activeIndexAtTime(aligned, state.currentTime) : -1;
  const active = isActiveStatus(state.status);

  return {
    activeTokenIndex,
    hasWordTiming,
    lines: sentences.map((line, index) => ({
      text: line,
      active: active && index === state.sentenceIndex && !hasWordTiming,
      ...(index === state.sentenceIndex && hasWordTiming ? {
        tokens: aligned.map((token, tokenIndex) => ({
          ...token,
          active: active && tokenIndex === activeTokenIndex,
        })),
      } : {}),
    })),
  };
}

export function isSameAudioVisualFrame(text: string, previous: AudioVisualState, next: AudioVisualState) {
  if (
    previous.status !== next.status
    || previous.sentenceIndex !== next.sentenceIndex
    || previous.rate !== next.rate
    || previous.error !== next.error
    || previous.words !== next.words
  ) return false;

  const previousModel = createAudioTranscriptModel(text, previous);
  const nextModel = createAudioTranscriptModel(text, next);
  return previousModel.hasWordTiming === nextModel.hasWordTiming
    && previousModel.activeTokenIndex === nextModel.activeTokenIndex;
}

export function createAudioVisualObserver(text: string, initial: AudioVisualState) {
  let latest = initial;
  let visual = initial;
  return {
    accept(next: AudioVisualState, publish: (state: AudioVisualState) => void) {
      latest = next;
      if (isSameAudioVisualFrame(text, visual, next)) return false;
      visual = next;
      publish(next);
      return true;
    },
    getLatest: () => latest,
    getVisual: () => visual,
  };
}

export function createMessageAudioIdentity(input: {
  id: string;
  text: string;
  languageCode: string;
  scope?: { userId: string; profileId: string } | null;
}) {
  return JSON.stringify([
    input.id,
    input.text,
    input.languageCode,
    input.scope?.userId ?? null,
    input.scope?.profileId ?? null,
  ]);
}

export function resolveAudioSkip(text: string, state: AudioVisualState, delta: -1 | 1) {
  const sentences = splitIntoSentences(text);
  if (!sentences.length) return null;
  const model = createAudioTranscriptModel(text, state);
  const currentLine = model.lines[state.sentenceIndex];
  if (model.hasWordTiming && currentLine?.tokens) {
    const target = skipAlignedIndex(currentLine.tokens, model.activeTokenIndex, delta);
    const seconds = currentLine.tokens[target]?.start;
    if (target !== model.activeTokenIndex && seconds !== undefined) {
      return { sentenceIndex: state.sentenceIndex, seconds };
    }
  }
  return {
    sentenceIndex: Math.max(0, Math.min(sentences.length - 1, state.sentenceIndex + delta)),
    seconds: 0,
  };
}

export function shouldShowAudioTranscript(transcriptEnabled: boolean, status: AudioVisualState['status']) {
  return transcriptEnabled || status === 'error';
}
