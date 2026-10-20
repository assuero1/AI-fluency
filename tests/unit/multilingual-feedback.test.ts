import { describe, expect, it } from 'vitest';
import { normalizeSummary } from '../../lib/learning/feedback';
describe('conversation feedback language', () => {
  it.each([['es', 'Mantuviste', 'Rutina de mañana'], ['en', 'You kept', 'Tomorrow’s routine']] as const)('keeps deterministic fallback in %s', (native, strengths, topic) => {
    const result = normalizeSummary({}, [], [], native);
    expect(result.strengths).toContain(strengths);
    expect(result.suggested_topics[0].title).toBe(topic);
    expect(result.recommended_focus).not.toContain('Expandir');
  });
});
