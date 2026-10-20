import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  appBottomNavItems,
  homeNavigationRoutes,
  resolveActiveNavKey,
} from '../../mobile/src/navigation/contract';

const mobileRoot = decodeURIComponent(new URL('../../mobile/src/', import.meta.url).pathname);
const source = (path: string) => readFileSync(`${mobileRoot}${path}`, 'utf8');

describe('mobile navigation parity', () => {
  it('uses the mobile labels and keeps Aprender at /new-words', () => {
    expect(appBottomNavItems.map(({ label }) => label)).toEqual(['Início', 'Conversar', 'Palavras', 'Aprender', 'Perfil']);
    expect(appBottomNavItems.find(({ label }) => label === 'Aprender')?.route).toBe('/new-words');
  });

  it('keeps Novas active throughout its result states and associates Calendar with Profile', () => {
    expect(resolveActiveNavKey('/new-words', 'words')).toBe('newWords');
    expect(resolveActiveNavKey('/new-words/result', 'words')).toBe('newWords');
    expect(resolveActiveNavKey('/calendar', 'calendar')).toBe('profile');
    expect(resolveActiveNavKey('/calendar-day', 'calendar')).toBe('profile');
  });

  it('exposes every Home shortcut destination from the frozen web source', () => {
    expect(homeNavigationRoutes).toEqual({
      calendar: '/calendar',
      feedback: '/progress',
      newWords: '/new-words',
      progress: '/progress',
      review: '/flashcards',
      words: '/words',
    });
  });

  it('wires topic suggestion, language selection and the post-onboarding first practice', () => {
    const home = source('features/home/HomeScreen.tsx');
    const languageSelection = source('features/onboarding/LanguageSelectionScreen.tsx');
    const start = source('features/chat/ConversationStartScreen.tsx');
    expect(start).toContain("'/api/topics/suggest'");
    expect(home).toContain("router.push('/chat')");
    expect(home).toContain("mode: 'language'");
    expect(start).toContain('createConversationStartController');
    expect(start).toContain('controller.canCancel()');
    expect(home).not.toContain('setSuggestions(');
    expect(source('features/profile/ProfileScreen.tsx')).toContain('profile.addLanguage');
    expect(languageSelection).toContain('buildLanguageSelectionPayload');
    expect(languageSelection).toContain('key={active.id}');
    expect(languageSelection).toContain('initialLanguageSelection(active)');
    expect(languageSelection).not.toContain('useEffect');
    expect(source('features/onboarding/OnboardingScreen.tsx')).toContain("'/api/conversations/start'");
    expect(source('features/onboarding/OnboardingScreen.tsx')).toContain('onboarding.firstConversation');
  });

  it('uses the Talkito catalog instead of approximate emoji in Task 4 surfaces', () => {
    const taskSources = [
      'components/AppBottomNav.tsx',
      'features/home/HomeScreen.tsx',
      'features/home/ConversationSetupModal.tsx',
      'features/onboarding/OnboardingScreen.tsx',
      'features/onboarding/LanguageSelectionScreen.tsx',
      'features/profile/ProfileScreen.tsx',
    ].map(source).join('\n');
    expect(taskSources).not.toMatch(/[🦎🔥🎯💬🎭🎉✨👤]/u);
  });
});
