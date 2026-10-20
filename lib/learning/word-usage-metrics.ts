type Usage = { fields: { user_id?: string; word_id?: string; credited_occurrences?: unknown } };
/** Only ledger evidence; historical aggregate-only uses remain unclassified. */
export function countUnassignedWordUses(summaries: Usage[], userId: string, wordId: string): number {
  const ids = new Set<string>();
  for (const row of summaries) {
    if (row.fields.user_id !== userId || row.fields.word_id !== wordId) continue;
    let ledger = row.fields.credited_occurrences;
    if (typeof ledger === 'string') { try { ledger = JSON.parse(ledger); } catch { continue; } }
    if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) continue;
    for (const [id, value] of Object.entries(ledger)) {
      if (!value || typeof value !== 'object' || value.correct !== true || value.senseId != null || (value.id !== undefined && value.id !== id) || !id.startsWith('occ:')) continue;
      try {
        const tuple = JSON.parse(id.slice(4));
        if (Array.isArray(tuple) && tuple.length === 4 && typeof tuple[0] === 'string' && tuple[0] && tuple[1] === 'user' && typeof tuple[2] === 'string' && tuple[2] && Number.isSafeInteger(tuple[3]) && tuple[3] > 0) ids.add(id);
      } catch { /* Invalid ledger evidence is not a count. */ }
    }
  }
  return ids.size;
}
