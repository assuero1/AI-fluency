import type { LearningScope, LearningScopeSnapshot } from '../api/query-keys';

export function sameProfileScope(left: LearningScope | null, right: LearningScope | null): boolean {
  return Boolean(left && right && left.userId === right.userId && left.profileId === right.profileId
    && (left.nativeLanguageCode ?? 'pt-BR') === (right.nativeLanguageCode ?? 'pt-BR')
    && (left.languageSettingsVersion ?? 1) === (right.languageSettingsVersion ?? 1));
}

export function bootstrapScopeNeedsTransition(snapshot: LearningScopeSnapshot, observed: LearningScope | null): boolean {
  return snapshot.status === 'ready' && Boolean(snapshot.scope && observed
    && snapshot.scope.userId === observed.userId && !sameProfileScope(snapshot.scope, observed)
    && (observed.languageSettingsVersion ?? 1) >= (snapshot.scope.languageSettingsVersion ?? 1));
}

// A confirmation may already contain a subsequent remote edit. Never publish a rollback.
export function confirmsObservedScope(observed: LearningScope, confirmed: LearningScope): boolean {
  return observed.userId === confirmed.userId && (
    (confirmed.languageSettingsVersion ?? 1) > (observed.languageSettingsVersion ?? 1)
    || ((confirmed.languageSettingsVersion ?? 1) === (observed.languageSettingsVersion ?? 1)
      && (confirmed.nativeLanguageCode ?? 'pt-BR') === (observed.nativeLanguageCode ?? 'pt-BR'))
  );
}
