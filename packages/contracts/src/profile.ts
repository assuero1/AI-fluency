export type InteractionMode = 'conversation' | 'simulation';

export function validateConversationGoal(enabled: boolean, input: string) {
  if (!enabled) return { valid: true, value: 0 };
  const value = Number(input);
  return { valid: Number.isInteger(value) && value >= 1 && value <= 50, value };
}
