import type { VocabularyUsageInput } from '@/lib/supabase/client';

/** Skip a write only when the durable ledger already contains every occurrence,
 * count, form and date bound. A resolved sense on an occurrence is preserved. */
export function knownVocabularyCreditConfirmed(fields: Record<string, unknown> | undefined, input: VocabularyUsageInput) {
  if (!fields || fields.word_id !== input.wordId || fields.conversation_id !== input.conversationId) return false;
  const parse = (value: unknown): unknown => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; } };
  const ledger = parse(fields.credited_occurrences);
  const forms = parse(fields.forms_json);
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || !Array.isArray(forms)) return false;
  return Number(fields.observed_count) >= input.observedCount
    && Number(fields.correct_use_count) >= input.correctUseCount
    && Number(fields.correction_count) >= input.correctionCount
    && Date.parse(String(fields.first_used_at)) <= Date.parse(input.firstUsedAt ?? input.usedAt)
    && Date.parse(String(fields.last_used_at)) >= Date.parse(input.usedAt)
    && input.forms.every(form => forms.includes(form))
    && Boolean(input.occurrences?.length)
    && input.occurrences!.every(occurrence => {
      const previous = (ledger as Record<string, { correct?: unknown }>)[occurrence.id];
      return previous?.correct === occurrence.correct;
    });
}
