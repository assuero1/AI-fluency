/** Validate model decisions against the sense IDs supplied for this word.
 * Translated glosses never establish or replace the identity of a known sense. */
export function validateSenseMatch(value: Record<string, unknown>, ownedSenses: readonly { id: string }[]): { kind: 'known'; senseId: string } | { kind: 'new' } | null {
  const id = value.matchedSenseId;
  if (value.sense_status === 'known_sense' && typeof id === 'string' && ownedSenses.some(sense => sense.id === id)) return { kind: 'known', senseId: id };
  if (value.sense_status === 'new_sense' && (id === null || id === undefined)) return { kind: 'new' };
  return null;
}
