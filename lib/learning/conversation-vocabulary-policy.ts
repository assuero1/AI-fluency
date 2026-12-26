import 'server-only';
import { getTeableClient } from '@/lib/supabase/client';

export const WORD_COUNT_NEW_ONLY = 'word-count-new-only-v1' as const;
export const HUNT_WORDS_ONLY = 'hunt-words-only-v1' as const;
export type NewConversationVocabularyPolicy = typeof WORD_COUNT_NEW_ONLY | typeof HUNT_WORDS_ONLY;
export type ConversationVocabularyPolicy = NewConversationVocabularyPolicy | 'legacy';
export function isNewConversationVocabularyPolicy(value: unknown): value is NewConversationVocabularyPolicy {
  return value === WORD_COUNT_NEW_ONLY || value === HUNT_WORDS_ONLY;
}
export type VocabularyConversationScope = { id: string; fields: { user_id: string; language_profile_id: string } };

/** The creation-time session marker is authoritative; callers cannot opt in later. */
export async function conversationVocabularyPolicy(conversation: VocabularyConversationScope): Promise<ConversationVocabularyPolicy> {
  const sessions = await getTeableClient().listRecordsWhereAll<{ configuration_json?: string }>('practiceSessions', [
    { field: 'conversation_id', value: conversation.id },
    { field: 'user_id', value: conversation.fields.user_id },
    { field: 'language_profile_id', value: conversation.fields.language_profile_id },
  ]);
  for (const session of sessions) {
    try {
      const policy = JSON.parse(session.fields.configuration_json ?? '{}')?.vocabularyPolicy;
      if (isNewConversationVocabularyPolicy(policy)) return policy;
    }
    catch { /* Malformed historical configuration never enables a new policy. */ }
  }
  return 'legacy';
}
