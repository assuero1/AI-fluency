import type { MeaningCandidate, MeaningVerdict } from '../../lib/learning/meaning-verification';
// Existing flow tests use approved content fixtures. Reviewer behavior and
// rejection paths are exercised separately in meaning-verification.test.ts.
export async function verifyVocabularyMeanings(items: readonly MeaningCandidate[]) {
  return new Map(items.map(item => [item.id, { verdict: 'valid', reason: 'Approved test fixture' } satisfies MeaningVerdict]));
}
export async function assertVerifiedMeanings() {}
