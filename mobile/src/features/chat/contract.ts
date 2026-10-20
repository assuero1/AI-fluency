import {
  detectHuntWords,
  parseHuntWords,
  type HuntWord,
} from '@talkito/contracts';

export { detectHuntWords, parseHuntWords };
export type { HuntWord };

export function normalizeChatMessage(value: string) {
  return value.trim();
}

export function createClientRequestId(now = Date.now(), random = Math.random().toString(36).slice(2, 10)) {
  return `message-${now}-${random.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`;
}

export type PendingChatRequest = { text: string; clientRequestId: string };

export function resolvePendingChatRequest(
  text: string,
  pending: PendingChatRequest | null,
  createId = createClientRequestId,
): PendingChatRequest {
  return pending?.text === text ? pending : { text, clientRequestId: createId() };
}
