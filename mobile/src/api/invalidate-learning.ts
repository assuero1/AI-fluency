import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { learningKeys, type LearningScope } from './query-keys';

type LearningDomain = 'home' | 'chat' | 'queue' | 'words' | 'new-words' | 'flashcards' | 'profile' | 'summary' | 'vocabulary' | 'calendar' | 'progress' | 'achievements' | 'teacher';

function domainKey(scope: LearningScope, domain: LearningDomain, resourceId?: string): QueryKey {
  if (domain === 'home') return learningKeys.home(scope);
  if (domain === 'chat') return resourceId ? learningKeys.chat(scope, resourceId) : learningKeys.chatDomain(scope);
  if (domain === 'queue') return learningKeys.queue(scope);
  if (domain === 'words') return learningKeys.wordsDomain(scope);
  if (domain === 'new-words') return learningKeys.newWords(scope);
  if (domain === 'flashcards') return learningKeys.flashcards(scope);
  if (domain === 'profile') return learningKeys.profile(scope);
  if (domain === 'summary') return resourceId ? learningKeys.summary(scope, resourceId) : learningKeys.summaryDomain(scope);
  if (domain === 'vocabulary') return learningKeys.vocabularyDomain(scope);
  if (domain === 'calendar') return learningKeys.calendarDomain(scope);
  if (domain === 'progress') return learningKeys.progress(scope);
  if (domain === 'achievements') return learningKeys.achievements(scope);
  return resourceId ? learningKeys.teacher(scope, resourceId) : learningKeys.teacherDomain(scope);
}

export async function invalidateLearning(client: QueryClient, scope: LearningScope, domains: readonly LearningDomain[], options: { chatId?: string; summaryId?: string; teacherId?: string } = {}) {
  await Promise.all(domains.map((domain) => client.invalidateQueries({
    queryKey: domainKey(scope, domain, domain === 'chat' ? options.chatId : domain === 'summary' ? options.summaryId : domain === 'teacher' ? options.teacherId : undefined),
    refetchType: 'active',
  })));
}

export function invalidateConversationOutcome(client: QueryClient, scope: LearningScope, conversationId: string) {
  void conversationId;
  return invalidateLearning(client, scope, ['home', 'chat', 'queue', 'words', 'vocabulary', 'progress', 'calendar']);
}

export function invalidateTrainingOutcome(client: QueryClient, scope: LearningScope, options: { wordIds?: readonly string[] } = {}) {
  const detailInvalidations = (options.wordIds ?? []).map((wordId) => client.invalidateQueries({ queryKey: learningKeys.word(scope, wordId), refetchType: 'active' }));
  return Promise.all([
    invalidateLearning(client, scope, ['home', 'queue', 'words', 'new-words', 'flashcards', 'progress', 'calendar', 'achievements']),
    ...detailInvalidations,
  ]).then(() => undefined);
}

export async function clearLearningQueries(client: QueryClient, userId: string) {
  const userKey = learningKeys.user(userId);
  await Promise.all([
    client.cancelQueries({ queryKey: userKey, exact: false }, { silent: true }),
    client.cancelQueries({ queryKey: learningKeys.all, exact: true }, { silent: true }),
    client.cancelQueries({ queryKey: learningKeys.inactive, exact: true }, { silent: true }),
    client.cancelQueries({ queryKey: learningKeys.bootstrapInactive, exact: true }, { silent: true }),
  ]);
  client.removeQueries({ queryKey: userKey, exact: false });
  client.removeQueries({ queryKey: learningKeys.all, exact: true });
  client.removeQueries({ queryKey: learningKeys.inactive, exact: true });
  client.removeQueries({ queryKey: learningKeys.bootstrapInactive, exact: true });
}

export async function clearLearningScopeQueries(client: QueryClient, scope: LearningScope) {
  const scopeKey = learningKeys.scope(scope);
  await client.cancelQueries({ queryKey: scopeKey, exact: false }, { silent: true });
  client.removeQueries({ queryKey: scopeKey, exact: false });
}
