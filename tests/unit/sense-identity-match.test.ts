import { describe, expect, it } from 'vitest';
import { validateSenseMatch } from '../../lib/learning/sense-identity-match';
const senses = [{ id: 'bank-money', translation: 'banco' }, { id: 'bank-river', translation: 'margem' }];
describe('sense identity across translated glosses', () => {
  it('accepts a known meaning by owned ID independent of translated text', () => {
    expect(validateSenseMatch({ matchedSenseId: 'bank-money', sense_status: 'known_sense' }, senses)).toEqual({ kind: 'known', senseId: 'bank-money' });
  });
  it('rejects a foreign sense and contradictory new/known decisions', () => {
    expect(validateSenseMatch({ matchedSenseId: 'foreign', sense_status: 'known_sense' }, senses)).toBeNull();
    expect(validateSenseMatch({ matchedSenseId: 'bank-money', sense_status: 'new_sense' }, senses)).toBeNull();
  });
  it('requires an explicit new meaning and no known ID', () => {
    expect(validateSenseMatch({ matchedSenseId: null, sense_status: 'new_sense' }, senses)).toEqual({ kind: 'new' });
    expect(validateSenseMatch({}, senses)).toBeNull();
  });
});
