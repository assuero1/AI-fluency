import { isNativeLanguageCode, type NativeLanguageCode } from '@talkito/contracts';
import { skipToken, type QueryFunction, type QueryKey, type UseQueryOptions } from '@tanstack/react-query';

export type LearningScope = { userId: string; profileId: string; nativeLanguageCode?: NativeLanguageCode; languageSettingsVersion?: number };

type ProfileScopePayload = {
  user?: { activeLanguageId?: string | null; nativeLanguageCode?: NativeLanguageCode; languageSettingsVersion?: number } | null;
  activeProfile?: { id?: string | null } | null;
};

export function resolveLearningScope(userId: string | null | undefined, profile: ProfileScopePayload | null | undefined): LearningScope | null {
  const normalizedUserId = userId?.trim();
  const activeLanguageId = profile?.user?.activeLanguageId?.trim();
  const profileId = profile?.activeProfile?.id?.trim();
  if (!normalizedUserId || !activeLanguageId || !profileId || activeLanguageId !== profileId) return null;
  return { userId: normalizedUserId, profileId,
    ...(isNativeLanguageCode(profile?.user?.nativeLanguageCode) ? { nativeLanguageCode: profile.user.nativeLanguageCode, languageSettingsVersion: profile.user.languageSettingsVersion ?? 1 } : {}),
  };
}

export const learningKeys = {
  all: ['learning'] as const,
  inactive: ['learning-inactive'] as const,
  bootstrapInactive: ['learning-profile-bootstrap-inactive'] as const,
  user: (userId: string) => ['learning', userId] as const,
  bootstrapProfile: (userId: string) => ['learning', userId, 'profile-bootstrap'] as const,
  scope: (scope: LearningScope) => ['learning', scope.userId, scope.profileId, ...(scope.nativeLanguageCode !== undefined || scope.languageSettingsVersion !== undefined ? [scope.nativeLanguageCode ?? 'pt-BR', scope.languageSettingsVersion ?? 1] : [])] as const,
  home: (scope: LearningScope) => [...learningKeys.scope(scope), 'home'] as const,
  chatDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'chat'] as const,
  chat: (scope: LearningScope, conversationId: string) => [...learningKeys.scope(scope), 'chat', conversationId] as const,
  queue: (scope: LearningScope) => [...learningKeys.scope(scope), 'practice-queue'] as const,
  wordsDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'words'] as const,
  words: (scope: LearningScope, filter: string, query: string, page: number) => [...learningKeys.wordsDomain(scope), 'list', filter, query, page] as const,
  word: (scope: LearningScope, wordId: string) => [...learningKeys.wordsDomain(scope), 'detail', wordId] as const,
  newWords: (scope: LearningScope) => [...learningKeys.scope(scope), 'new-words'] as const,
  flashcards: (scope: LearningScope) => [...learningKeys.scope(scope), 'flashcards'] as const,
  profile: (scope: LearningScope) => [...learningKeys.scope(scope), 'profile'] as const,
  summaryDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'summary'] as const,
  summary: (scope: LearningScope, conversationId: string) => [...learningKeys.scope(scope), 'summary', conversationId] as const,
  vocabularyDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'vocabulary'] as const,
  vocabulary: (scope: LearningScope, conversationId: string) => [...learningKeys.vocabularyDomain(scope), conversationId] as const,
  calendarDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'calendar'] as const,
  calendar: (scope: LearningScope, month: string) => [...learningKeys.calendarDomain(scope), 'month', month] as const,
  calendarDay: (scope: LearningScope, date: string) => [...learningKeys.calendarDomain(scope), 'day', date] as const,
  progress: (scope: LearningScope) => [...learningKeys.scope(scope), 'progress'] as const,
  achievements: (scope: LearningScope) => [...learningKeys.scope(scope), 'achievements'] as const,
  teacherDomain: (scope: LearningScope) => [...learningKeys.scope(scope), 'teacher'] as const,
  teacher: (scope: LearningScope, conversationId: string) => [...learningKeys.scope(scope), 'teacher', conversationId] as const,
};

export function learningQueryOptions<TData>(
  scope: LearningScope | null,
  key: (scope: LearningScope) => QueryKey,
  queryFn: QueryFunction<TData>,
): UseQueryOptions<TData, Error, TData, QueryKey> {
  const queryable = Boolean(scope && isLearningScopeQueryable(scope));
  const guardedQueryFn: QueryFunction<TData> | typeof skipToken = queryable ? queryFn : skipToken;
  return {
    queryKey: scope ? key(scope) : learningKeys.inactive,
    queryFn: guardedQueryFn,
    enabled: queryable,
  };
}

export function resolveFreshProfileRefresh<TData extends { profile: ProfileScopePayload }>(
  userId: string,
  expectedProfileId: string | null,
  result: { isSuccess: boolean; data?: TData },
  expectedLanguageContext?: Pick<LearningScope, 'nativeLanguageCode' | 'languageSettingsVersion'>,
) {
  if (!result.isSuccess || !result.data) return null;
  const scope = resolveLearningScope(userId, result.data.profile);
  if (!scope || (expectedProfileId && scope.profileId !== expectedProfileId)) return null;
  if (expectedLanguageContext && ((scope.nativeLanguageCode ?? 'pt-BR') !== expectedLanguageContext.nativeLanguageCode
    || (scope.languageSettingsVersion ?? 1) !== expectedLanguageContext.languageSettingsVersion)) return null;
  return scope;
}

export type LearningScopeSnapshot = {
  status: 'loading' | 'signed-out' | 'resolving' | 'ready' | 'switching' | 'refresh-error';
  userId: string | null;
  scope: LearningScope | null;
};

function scopesMatch(left: LearningScope | null, right: LearningScope | null) {
  return Boolean(left && right && left.userId === right.userId && left.profileId === right.profileId && (left.nativeLanguageCode ?? 'pt-BR') === (right.nativeLanguageCode ?? 'pt-BR') && (left.languageSettingsVersion ?? 1) === (right.languageSettingsVersion ?? 1));
}

export function createLearningScopeController(initial: LearningScopeSnapshot = { status: 'loading', userId: null, scope: null }) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const emit = (next: LearningScopeSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    beginSession(userId: string) {
      const normalized = userId.trim();
      if (!normalized) return this.endSession();
      if (snapshot.userId === normalized && snapshot.status !== 'signed-out') return snapshot.scope;
      const previous = snapshot.scope;
      emit({ status: 'resolving', userId: normalized, scope: null });
      return previous;
    },
    resolveProfile(userId: string, profileId: string, context?: Pick<LearningScope, 'nativeLanguageCode' | 'languageSettingsVersion'>) {
      const normalizedProfileId = profileId.trim();
      if (!normalizedProfileId || snapshot.userId !== userId || snapshot.status === 'signed-out') return false;
      emit({ status: 'ready', userId, scope: { userId, profileId: normalizedProfileId, ...context } });
      return true;
    },
    markResolving(userId: string) {
      if (snapshot.userId !== userId || snapshot.status === 'signed-out') return false;
      emit({ status: 'resolving', userId, scope: null });
      return true;
    },
    beginProfileTransition(scope: LearningScope) {
      if (!scopesMatch(snapshot.scope, scope) || (snapshot.status !== 'ready' && snapshot.status !== 'refresh-error')) return false;
      emit({ status: 'switching', userId: scope.userId, scope });
      return true;
    },
    failProfileTransition(scope: LearningScope) {
      if (!scopesMatch(snapshot.scope, scope) || snapshot.status !== 'switching') return false;
      emit({ status: 'refresh-error', userId: scope.userId, scope });
      return true;
    },
    endSession() {
      const previous = snapshot.scope;
      emit({ status: 'signed-out', userId: null, scope: null });
      return previous;
    },
  };
}

export const learningScopeController = createLearningScopeController();

export function isLearningScopeQueryable(
  scope: LearningScope,
  snapshot: LearningScopeSnapshot = learningScopeController.getSnapshot(),
) {
  return snapshot.status === 'ready' && scopesMatch(snapshot.scope, scope);
}

type LearningScopePublisher = Pick<ReturnType<typeof createLearningScopeController>, 'resolveProfile'>;

export async function publishLearningScopeAfter(
  controller: LearningScopePublisher,
  scope: LearningScope,
  beforePublish?: () => void | Promise<void>,
) {
  await beforePublish?.();
  return controller.resolveProfile(scope.userId, scope.profileId, { ...(scope.nativeLanguageCode ? { nativeLanguageCode: scope.nativeLanguageCode } : {}), ...(scope.languageSettingsVersion !== undefined ? { languageSettingsVersion: scope.languageSettingsVersion } : {}) });
}
