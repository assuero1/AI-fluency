import type { QueryClient } from '@tanstack/react-query';

import { invalidateTrainingOutcome } from '../../api/invalidate-learning';
import type { LearningScope } from '../../api/query-keys';

type AbandonSnapshot = {
  answeredSentenceIds: readonly string[];
  sentences: readonly { id: string; targetWordId: string }[];
};

export function affectedNewWordsWordIds(snapshot: AbandonSnapshot) {
  const answered = new Set(snapshot.answeredSentenceIds);
  return [...new Set(snapshot.sentences.filter((sentence) => answered.has(sentence.id)).map((sentence) => sentence.targetWordId).filter(Boolean))];
}

export function invalidateNewWordsAbandonOutcome(client: QueryClient, scope: LearningScope, snapshot: AbandonSnapshot) {
  return invalidateTrainingOutcome(client, scope, { wordIds: affectedNewWordsWordIds(snapshot) });
}
