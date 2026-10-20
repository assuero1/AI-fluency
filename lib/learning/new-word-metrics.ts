/** New spelling credit is independent of the number of practiced meaning targets. */
export function newSpellingCredit(fields: { configuration_json?: string; selected_word_count?: number }): number {
  let configuration: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(fields.configuration_json ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) configuration = parsed as Record<string, unknown>;
  } catch { /* Historical sessions retain their original counting semantics. */ }
  if (configuration.vocabularyLearningPolicy !== 'sense-curriculum-v1') {
    const count = Number(fields.selected_word_count ?? 0);
    return Number.isFinite(count) ? Math.max(0, count) : 0;
  }
  // Missing or malformed curriculum metadata cannot establish a new spelling.
  const targets = Array.isArray(configuration.curriculumTargets) ? configuration.curriculumTargets : [];
  return new Set(targets.flatMap((target: unknown) => {
    if (!target || typeof target !== 'object') return [];
    const record = target as Record<string, unknown>;
    return record.kind === 'new_word' && typeof record.wordId === 'string' && record.wordId.trim() ? [record.wordId] : [];
  })).size;
}
