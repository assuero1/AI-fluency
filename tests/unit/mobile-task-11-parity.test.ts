import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('mobile Task 11 parity shell', () => {
  it('does not expose roadmap copy or emoji placeholders to learners', () => {
    const files = [
      'mobile/src/features/home/HomeScreen.tsx',
      'mobile/src/features/profile/ProfileScreen.tsx',
      'mobile/src/app/+not-found.tsx',
      'mobile/src/features/auth/ResetPasswordScreen.tsx',
    ].map(read).join('\n');
    expect(files).not.toMatch(/próxim[oa] tela deste lote|ainda será adicionada|🦎|🔐|🔑|✅/u);
  });

  it('uses the web not-found copy and file export adapter', () => {
    const notFound = read('mobile/src/app/+not-found.tsx');
    const profile = read('mobile/src/features/profile/ProfileScreen.tsx');
    expect(notFound).toContain('Página não encontrada');
    expect(notFound).toContain('O endereço que você tentou abrir não existe ou foi movido.');
    expect(notFound).toContain('Voltar ao início');
    expect(notFound).toContain("router.replace('/')");
    expect(profile).toContain('exportLearningData');
    expect(profile).not.toContain('Share.share');
    expect(notFound).not.toContain('TalkitoIcon');
  });

  it('keeps QA inaccessible outside development and binds reconnect state', () => {
    expect(read('mobile/src/app/qa.tsx')).toContain("appVariant !== 'development'");
    const layout = read('mobile/src/app/_layout.tsx');
    expect(layout).toContain('onlineManager');
    expect(layout).toContain('subscribeConnectivity');
  });

  it('does not leave password recovery loading forever when no deep link arrives', () => {
    const reset = read('mobile/src/features/auth/ResetPasswordScreen.tsx');
    expect(reset).toContain("setTimeout(() => setStatus('invalid')");
    expect(reset).toContain('clearTimeout(timeout)');
  });

  it('avoids an authenticated-session flash and preserves keyboard submit flows', () => {
    const entry = read('mobile/src/app/index.tsx');
    const auth = read('mobile/src/features/auth/AuthScreen.tsx');
    const onboarding = read('mobile/src/features/onboarding/OnboardingScreen.tsx');
    expect(entry).toContain('if (session === undefined || session) return <LoadingState');
    expect(entry).toContain('<AuthScreen initialMode={initialMode} key={initialMode} />');
    expect(auth).toContain('onSubmitEditing={() => void submit()}');
    expect(onboarding).toContain('automaticallyAdjustKeyboardInsets');
  });

  it('offers retries for both summary resources instead of presenting failures as empty data', () => {
    const summary = read('mobile/src/features/summary/SummaryScreen.tsx');
    expect(summary).toContain('onRetry={() => void summary.refetch()}');
    expect(summary).toContain('onPress={() => void candidates.refetch()}');
  });

  it('uses the exact W export name and profile navigation content', () => {
    const exportFile = read('mobile/src/features/profile/export-file.ts');
    const profile = read('mobile/src/features/profile/ProfileScreen.tsx');
    expect(exportFile).toContain('ai-fluency-');
    expect(exportFile).toContain('sem-idioma');
    expect(profile).toContain('profile.navigationAccount');
    expect(profile).not.toContain('Progresso e XP');
    expect(profile.indexOf('profile.data')).toBeLessThan(profile.indexOf('profile.navigationAccount'));
  });

  it('binds the committed transition barrier and bootstrap retry to real screens', () => {
    const profile = read('mobile/src/features/profile/ProfileScreen.tsx');
    const language = read('mobile/src/features/onboarding/LanguageSelectionScreen.tsx');
    const onboarding = read('mobile/src/features/onboarding/OnboardingScreen.tsx');
    const home = read('mobile/src/features/home/HomeScreen.tsx');
    expect(profile).toContain('runProfileTransition');
    expect(profile).toContain('profileTransition.phase');
    expect(profile).toContain('withProfileLanguageSwitchLock(operationLock, setPending');
    expect(read('mobile/src/features/profile/language-switch-action.ts')).toContain('setPending(false)');
    expect(profile).toContain("profileTransition.cleanupPhase !== 'idle'");
    expect(profile).toContain('retryProfileCleanup()');
    expect(language).toContain('runProfileTransition');
    expect(onboarding).toContain('runProfileTransition');
    expect(home).toContain('retryProfileResolution');
    expect(language).not.toContain('refreshProfile');
    expect(onboarding).not.toContain('refreshProfile');
    expect(profile).toContain('await clearLearningScopeQueries(queryClient, scope)');
    expect(language).toContain('await clearLearningScopeQueries(queryClient, scope)');
    expect(home).toContain("query.error && !query.data");
    expect(read('mobile/src/auth/client.ts')).toContain('authRefreshBinding.acquire()');
  });
});
