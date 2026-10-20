import 'server-only';
import { getTeableClient, type TeableRecord } from '@/lib/supabase/client';
import type { ConversationFields, MessageFields, WordUsageSummaryFields } from './conversations';

type LedgerSummary = WordUsageSummaryFields & { credited_occurrences?: unknown };
/** Derive only evidenced per-sense dates. Historical aggregate dates are not guesses for a sense. */
export async function deriveSenseUsageDates(input: { wordId: string; userId: string; profileId: string; senseIds: string[]; summaries: TeableRecord<WordUsageSummaryFields>[] }) {
  const allowedSenses = new Set(input.senseIds);
  const occurrences = new Map<string, Array<{ messageId: string; senseId: string }>>();
  for (const summary of input.summaries) {
    const fields = summary.fields as LedgerSummary;
    if (fields.user_id !== input.userId || fields.word_id !== input.wordId || !fields.conversation_id) continue;
    let ledger = fields.credited_occurrences;
    if (typeof ledger === 'string') { try { ledger = JSON.parse(ledger); } catch { continue; } }
    if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) continue;
    for (const [id, entry] of Object.entries(ledger)) {
      if (!entry || typeof entry !== 'object' || entry.correct !== true || typeof entry.senseId !== 'string' || !allowedSenses.has(entry.senseId) || (entry.id !== undefined && entry.id !== id) || !id.startsWith('occ:')) continue;
      let tuple: unknown;
      try { tuple = JSON.parse(id.slice(4)); } catch { continue; }
      if (!Array.isArray(tuple) || tuple.length !== 4 || typeof tuple[0] !== 'string' || !tuple[0] || tuple[1] !== 'user' || typeof tuple[2] !== 'string' || !tuple[2] || !Number.isSafeInteger(tuple[3]) || tuple[3] < 1) continue;
      const items = occurrences.get(fields.conversation_id) ?? [];
      items.push({ messageId: tuple[0], senseId: entry.senseId });
      occurrences.set(fields.conversation_id, items);
    }
  }
  const client = getTeableClient();
  const latest = new Map<string, number>();
  const conversations = [...occurrences];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, conversations.length) }, async () => {
    while (next < conversations.length) {
      const [conversationId, items] = conversations[next++];
      const owned = await client.listRecordsWhereAll<ConversationFields>('conversations', [{ field: 'id', value: conversationId }, { field: 'user_id', value: input.userId }, { field: 'language_profile_id', value: input.profileId }]);
      if (!owned.some(row => row.id === conversationId && row.fields.user_id === input.userId && row.fields.language_profile_id === input.profileId)) continue;
      const messages = await client.listRecordsWhereAll<MessageFields>('messages', [{ field: 'user_id', value: input.userId }, { field: 'conversation_id', value: conversationId }]);
      const messageDates = new Map(messages.filter(row => row.fields.user_id === input.userId && row.fields.conversation_id === conversationId && row.fields.role === 'user').map(row => [row.id, Date.parse(row.fields.created_at)]));
      for (const item of items) {
        const timestamp = messageDates.get(item.messageId);
        if (timestamp !== undefined && Number.isFinite(timestamp) && timestamp > (latest.get(item.senseId) ?? -Infinity)) latest.set(item.senseId, timestamp);
      }
    }
  }));
  return new Map([...latest].map(([senseId, timestamp]) => [senseId, new Date(timestamp).toISOString()]));
}
