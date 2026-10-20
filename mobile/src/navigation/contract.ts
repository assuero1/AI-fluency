export type PrimaryNavKey = 'home' | 'chat' | 'words' | 'newWords' | 'profile';
export type ScreenNavKey = PrimaryNavKey | 'calendar';

export const appBottomNavItems = [
  { key: 'home', label: 'Início', route: '/home' },
  { key: 'chat', label: 'Conversar', route: '/chat' },
  { key: 'words', label: 'Palavras', route: '/words' },
  { key: 'newWords', label: 'Aprender', route: '/new-words' },
  { key: 'profile', label: 'Perfil', route: '/profile' },
] as const satisfies readonly { key: PrimaryNavKey; label: string; route: string }[];

export const homeNavigationRoutes = {
  calendar: '/calendar',
  feedback: '/progress',
  newWords: '/new-words',
  progress: '/progress',
  review: '/flashcards',
  words: '/words',
} as const;

export function resolveActiveNavKey(pathname: string, fallback: ScreenNavKey): PrimaryNavKey {
  if (pathname === '/new-words' || pathname.startsWith('/new-words/')) return 'newWords';
  if (pathname === '/calendar' || pathname.startsWith('/calendar-') || pathname.startsWith('/calendar/')) return 'profile';
  if (pathname === '/profile' || pathname.startsWith('/profile/') || pathname === '/achievements') return 'profile';
  return fallback === 'calendar' ? 'profile' : fallback;
}
