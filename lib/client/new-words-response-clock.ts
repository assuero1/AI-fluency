import { createPracticeClock } from '@talkito/contracts';

type PageDocument = Pick<Document, 'visibilityState' | 'hasFocus' | 'addEventListener' | 'removeEventListener'>;
type PageWindow = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/** Bind only while an answer is open. Hidden/blurred pages cannot earn time. */
export function bindNewWordsResponseClock(clock: ReturnType<typeof createPracticeClock>, page: PageDocument, browser: PageWindow) {
  let hiddenByNavigation = false;
  const refresh = () => clock.setActive(!hiddenByNavigation && page.visibilityState === 'visible' && page.hasFocus());
  const leave = () => { hiddenByNavigation = true; clock.setActive(false); };
  const enter = () => { hiddenByNavigation = false; refresh(); };
  page.addEventListener('visibilitychange', refresh);
  browser.addEventListener('focus', refresh);
  browser.addEventListener('blur', refresh);
  browser.addEventListener('pagehide', leave);
  browser.addEventListener('pageshow', enter);
  const timer = setInterval(() => clock.milliseconds(), 10_000);
  refresh();
  return () => {
    clock.setActive(false);
    clearInterval(timer);
    page.removeEventListener('visibilitychange', refresh);
    browser.removeEventListener('focus', refresh);
    browser.removeEventListener('blur', refresh);
    browser.removeEventListener('pagehide', leave);
    browser.removeEventListener('pageshow', enter);
  };
}
