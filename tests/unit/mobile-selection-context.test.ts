import { describe, expect, it } from 'vitest';

import { buildSelectionExplanation } from '../../mobile/src/features/chat/selection-contract';

describe('mobile selected-text explanation', () => {
  it('limits selected text and its surrounding context', () => {
    const selected = `selected ${'x'.repeat(400)}`;
    const result = buildSelectionExplanation(selected, `${selected} context ${'y'.repeat(1200)}`)!;
    expect(result.text.startsWith('selected')).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(300);
    expect(result.context.length).toBeLessThanOrEqual(900);
  });

  it('falls back to the message when no text is selected', () => {
    expect(buildSelectionExplanation('', 'Full message', 'en')).toEqual({ text: 'Full message', context: 'Full message', language: 'en' });
  });

  it('rejects a selected fragment that is not present in the bounded message context', () => {
    expect(buildSelectionExplanation('forged selection', 'Full message', 'en')).toBeNull();
    expect(buildSelectionExplanation('outside', `${'x'.repeat(901)}outside`, 'en')).toBeNull();
  });
});
