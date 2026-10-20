import AsyncStorage from '@react-native-async-storage/async-storage';

import type { PendingChatRequest } from '@/features/chat/contract';

const PENDING_MESSAGE_PREFIX = '@talkito/pending-chat-message/';

function storageKey(conversationId: string) {
  return `${PENDING_MESSAGE_PREFIX}${conversationId}`;
}

function parsePendingMessage(value: string | null): PendingChatRequest | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<PendingChatRequest>;
    if (typeof parsed.text !== 'string' || !parsed.text.trim() || parsed.text.length > 4000) return null;
    if (typeof parsed.clientRequestId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(parsed.clientRequestId)) return null;
    return { text: parsed.text, clientRequestId: parsed.clientRequestId };
  } catch {
    return null;
  }
}

export async function loadPendingChatMessage(conversationId: string) {
  return parsePendingMessage(await AsyncStorage.getItem(storageKey(conversationId)));
}

export async function savePendingChatMessage(conversationId: string, request: PendingChatRequest) {
  await AsyncStorage.setItem(storageKey(conversationId), JSON.stringify(request));
}

export async function clearPendingChatMessage(conversationId: string) {
  await AsyncStorage.removeItem(storageKey(conversationId));
}

export async function clearAllPendingChatMessages() {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(PENDING_MESSAGE_PREFIX));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
