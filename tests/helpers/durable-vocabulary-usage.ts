type Row = { id: string; fields: Record<string, unknown> };
type Input = {
  wordId: string; conversationId: string; forms: string[]; observedCount: number;
  correctUseCount: number; correctionCount: number; usedAt: string; firstUsedAt?: string;
  senseId?: string; desiredSenseUses: number;
  occurrences?: Array<{ id: string; correct: boolean; senseId?: string }>;
};

/** Transactional in-memory double. On failure, all staged counter/ledger writes roll back. */
export function durableVocabularyUsageDouble(tables: { words: Row[]; senses: Row[]; summaries: Row[] },
  createRecord: (table: string, fields: Record<string, unknown>) => Promise<Row>,
  updateRecord: (table: string, id: string, fields: Record<string, unknown>) => Promise<Row>) {
  return async (input: Input) => {
    const before = structuredClone(tables);
    try {
      const word = tables.words.find(row => row.id === input.wordId)!;
      const usageKey = JSON.stringify([input.wordId, input.conversationId]);
      const old = tables.summaries.find(row => row.fields.usage_key === usageKey);
      const previous = Number(old?.fields.correct_use_count ?? 0);
      const occurrences = { ...(old?.fields.credited_occurrences as Record<string, { correct: boolean; senseId?: string }> ?? {}) };
      for (const occurrence of input.occurrences ?? []) {
        const prior = occurrences[occurrence.id];
        if (prior && (prior.correct !== occurrence.correct || (prior.senseId && occurrence.senseId && prior.senseId !== occurrence.senseId))) throw new Error('occurrence_credit_conflict');
        occurrences[occurrence.id] = prior?.senseId && !occurrence.senseId ? prior : occurrence;
      }
      const correct = Math.max(previous, input.occurrences ? Object.values(occurrences).filter(item => item.correct).length : input.correctUseCount);
      const senseUses = { ...(old?.fields.sense_uses as Record<string, number> ?? {}) };
      if (input.senseId) {
        const sense = tables.senses.find(row => row.id === input.senseId)!;
        const priorSense = senseUses[input.senseId] ?? (old && old.fields.sense_uses == null ? previous : 0);
        const desired = Math.max(priorSense, input.occurrences ? Object.values(occurrences).filter(item => item.correct && item.senseId === input.senseId).length : input.desiredSenseUses);
        await updateRecord('wordSenses', sense.id, { total_uses: Number(sense.fields.total_uses ?? 0) + desired - priorSense });
        senseUses[input.senseId] = desired;
      }
      const parseForms = (value: unknown): string[] => typeof value === 'string' ? JSON.parse(value) : (value as string[] ?? []);
      await updateRecord('words', word.id, {
        total_uses: Number(word.fields.total_uses ?? 0) + correct - previous,
        forms_json: JSON.stringify([...new Set([...parseForms(word.fields.forms_json), ...input.forms])]),
        ...(input.correctUseCount ? { last_used_at: input.usedAt } : {}),
      });
      const fields = {
        Name: input.forms[0] ?? word.fields.lemma, user_id: word.fields.user_id,
        usage_key: usageKey, word_id: input.wordId, conversation_id: input.conversationId,
        forms_json: JSON.stringify([...new Set([...parseForms(old?.fields.forms_json), ...input.forms])]),
        observed_count: Math.max(Number(old?.fields.observed_count ?? 0), input.occurrences ? Object.keys(occurrences).length : input.observedCount),
        correct_use_count: correct, correction_count: Math.max(Number(old?.fields.correction_count ?? 0), input.correctionCount),
        first_used_at: [old?.fields.first_used_at as string, input.firstUsedAt ?? input.usedAt].filter(Boolean).sort()[0], last_used_at: input.usedAt,
        sense_uses: senseUses, credited_occurrences: occurrences,
      };
      return old ? await updateRecord('wordUsageSummaries', old.id, fields) : await createRecord('wordUsageSummaries', fields);
    } catch (error) {
      for (const key of ['words', 'senses', 'summaries'] as const) {
        tables[key].splice(0, tables[key].length, ...before[key]);
      }
      throw error;
    }
  };
}

/** Adoption marker + feedback increment commit together; no marker is cleared on failure. */
export async function applyVocabularyAdoptionsDouble(tables: { words: Row[]; summaries: Row[] }, conversationId: string,
  apply: (count: number) => Promise<unknown> = async () => undefined) {
  const pending = tables.words.filter(word => word.fields.vocabulary_adopted_from_conversation_id === conversationId
    && !word.fields.vocabulary_adoption_feedback_applied_at
    && tables.summaries.some(summary => summary.fields.word_id === word.id && summary.fields.conversation_id === conversationId));
  if (!pending.length) return 0;
  await apply(pending.length);
  for (const word of pending) word.fields.vocabulary_adoption_feedback_applied_at = '2026-10-15T12:00:00Z';
  return pending.length;
}
