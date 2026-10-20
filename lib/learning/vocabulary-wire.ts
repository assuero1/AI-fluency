import { LearningStateError } from './access';

/** Short transport IDs never replace persisted occurrence/sense identities. */
export function vocabularyWireItems<T extends { id: string; context?: string }>(items: readonly T[]) {
  const ids = new Map(items.map((item, index) => [`i${index}`, item.id]));
  const counts = new Map<string, number>();
  for (const item of items) if (item.context) counts.set(item.context, (counts.get(item.context) ?? 0) + 1);
  const contextIds = new Map([...counts].filter(([context, count]) => count > 1 && context.length > 80)
    .map(([context], index) => [context, `c${index}`]));
  return {
    items: items.map((item, index) => {
      const contextRef = item.context && contextIds.get(item.context);
      if (!contextRef) return { ...item, id: `i${index}` };
      return { ...item, id: `i${index}`, context: undefined, contextRef };
    }),
    ...(contextIds.size ? { contexts: Object.fromEntries([...contextIds].map(([context, id]) => [id, context])) } : {}),
    restore(rows: unknown[]): unknown[] {
      const seen = new Set<string>();
      return rows.map(row => {
        if (!row || typeof row !== 'object' || typeof (row as { id?: unknown }).id !== 'string') {
          throw new LearningStateError('Identidade da análise de vocabulário inválida.', 503);
        }
        const value = row as Record<string, unknown> & { id: string };
        if (!ids.has(value.id) || seen.has(value.id)) throw new LearningStateError('Identidade da análise de vocabulário inválida.', 503);
        seen.add(value.id);
        return { ...value, id: ids.get(value.id)! };
      });
    },
  };
}

/** Bound both the number and input size; a large context is never truncated. */
export function vocabularyAnalysisBatches<T>(items: readonly T[], sizeOf = (item: T) => JSON.stringify(item).length) {
  const batches: T[][] = [];
  let batch: T[] = [], size = 0;
  for (const item of items) {
    const length = sizeOf(item);
    if (batch.length && (batch.length >= 8 || size + length > 4500)) {
      batches.push(batch); batch = []; size = 0;
    }
    batch.push(item); size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}
