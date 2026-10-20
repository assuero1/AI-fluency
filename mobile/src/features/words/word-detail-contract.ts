import { translateUi, type InterfaceLocale } from '@talkito/contracts';

export type WordDetailActionState = {
  senseSaving: boolean;
  audioLoading: boolean;
  practiceBusy: boolean;
};

export const initialWordDetailActions: WordDetailActionState = {
  senseSaving: false,
  audioLoading: false,
  practiceBusy: false,
};

export function reduceWordDetailActions(
  state: WordDetailActionState,
  action: { type: 'sense' | 'audio' | 'practice'; pending: boolean },
): WordDetailActionState {
  if (action.type === 'sense') return { ...state, senseSaving: action.pending };
  if (action.type === 'audio') return { ...state, audioLoading: action.pending };
  return { ...state, practiceBusy: action.pending };
}

export async function stopWordDetailAudio(
  ownerId: string,
  controls: { stop: (ownerId: string) => Promise<void> },
) {
  await controls.stop(ownerId);
}

export async function saveWordSense(
  wordId: string,
  input: { translation: string; partOfSpeech: string; exampleSentence: string },
  effects: {
    request: (path: string, init: { method: 'POST'; body: string }) => Promise<unknown>;
    refetch: () => Promise<unknown>;
    invalidateWords: () => Promise<unknown>;
  },
) {
  const payload = {
    translation: input.translation.trim(),
    partOfSpeech: input.partOfSpeech.trim(),
    exampleSentence: input.exampleSentence.trim(),
  };
  if (!wordId || !payload.translation) return false;
  await effects.request(`/api/words/${encodeURIComponent(wordId)}/senses`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await effects.refetch();
  await effects.invalidateWords();
  return true;
}


/** Historical rows without an attributable sense date have no date label. */
export function senseLastUsedLabel(value: string | null | undefined, locale: InterfaceLocale) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp));
  return translateUi(locale, 'ml.detail.lastUsedAt', { date });
}
