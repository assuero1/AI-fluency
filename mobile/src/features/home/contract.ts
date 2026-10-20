import { validateConversationGoal, type InteractionMode } from '@talkito/contracts';

export { validateConversationGoal };
export type { InteractionMode };

export type ConversationStartDraft = {
  title: string;
  mode: string;
  topicId?: string;
  source?: string;
  reason?: string;
};

export type ConfirmedConversationStart = ConversationStartDraft & {
  interactionMode: InteractionMode;
  targetUserMessageCount: number;
  huntWordCount: number;
};

export function validatePracticeWordCount(enabled: boolean, input: string, available: number) {
  if (!enabled) return { valid: true as const, value: 0 };
  const value = Number(input);
  const limit = Math.max(0, Math.floor(available));
  if (!Number.isInteger(value) || value < 1 || value > limit) return { valid: false as const, value: 0 };
  return { valid: true as const, value };
}

export type TopicSuggestion = {
  id?: string;
  title: string;
  meta: string;
  badge: string;
  source?: string;
  reason?: string;
};

export function buildConversationStart(
  draft: ConversationStartDraft,
  interactionMode: InteractionMode,
  goalEnabled: boolean,
  goalInput: string,
  practiceWords: { enabled: boolean; input: string; available: number } = { enabled: false, input: '', available: 0 },
): ConfirmedConversationStart {
  const goal = validateConversationGoal(goalEnabled, goalInput);
  if (!goal.valid) throw new RangeError('Use uma meta inteira de 1 a 50 mensagens.');
  const words = validatePracticeWordCount(practiceWords.enabled, practiceWords.input, practiceWords.available);
  if (!words.valid) throw new RangeError(`Escolha de 1 a ${Math.max(0, Math.floor(practiceWords.available))} palavras.`);
  return {
    ...draft,
    interactionMode: draft.mode === 'free_conversation' ? 'conversation' : interactionMode,
    targetUserMessageCount: goal.value,
    huntWordCount: words.value,
  };
}

export function createSingleFlightAction() {
  let inFlight = false;
  return {
    pending: () => inFlight,
    async run<TResult>(action: () => Promise<TResult>): Promise<TResult | null> {
      if (inFlight) return null;
      inFlight = true;
      try {
        return await action();
      } finally {
        inFlight = false;
      }
    },
  };
}

export function createConversationStartController() {
  const flight = createSingleFlightAction();
  return {
    canCancel: () => !flight.pending(),
    pending: flight.pending,
    start: flight.run,
  };
}

export function mergeTopicSuggestion<TSuggestion extends TopicSuggestion>(
  current: readonly TSuggestion[],
  suggestion: TSuggestion,
) {
  return [suggestion, ...current.filter((item) => item.title !== suggestion.title)].slice(0, 3);
}
