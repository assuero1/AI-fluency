import { afterEach, expect, it, vi } from 'vitest';
import { createPracticeClock } from '../../packages/contracts/src/practice-clock';
import { bindNewWordsResponseClock } from '../../lib/client/new-words-response-clock';

afterEach(() => vi.useRealTimers());

function pageFixture() {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible', focused: true, hasFocus() { return this.focused; } });
  const browser = new EventTarget();
  return { page, browser, bind(clock: ReturnType<typeof createPracticeClock>) {
    return bindNewWordsResponseClock(clock, page as unknown as Document, browser as unknown as Window);
  } };
}

it('web answer accumulates only visible focused work, excluding submit and feedback pauses', () => {
  vi.useFakeTimers();
  const fixture = pageFixture();
  let now = 0;
  const clock = createPracticeClock(() => now);
  let stop = fixture.bind(clock);
  now += 4000;
  fixture.page.focused = false; fixture.browser.dispatchEvent(new Event('blur'));
  now += 60_000;
  fixture.page.focused = true; fixture.browser.dispatchEvent(new Event('focus'));
  now += 3000;
  fixture.page.visibilityState = 'hidden'; fixture.page.dispatchEvent(new Event('visibilitychange'));
  now += 120_000;
  fixture.page.visibilityState = 'visible'; fixture.page.dispatchEvent(new Event('visibilitychange'));
  now += 2000; stop(); // submit pauses the effect before waiting for the server
  now += 60_000;
  expect(clock.milliseconds()).toBe(9000);
  stop = fixture.bind(clock); // retry resumes the same sentence clock
  now += 1000; stop();
  now += 60_000; // feedback cannot earn time
  expect(clock.milliseconds()).toBe(10_000);
  expect(vi.getTimerCount()).toBe(0);
});

it('reload creates a fresh response clock and pagehide never accrues an offline gap', () => {
  vi.useFakeTimers();
  const fixture = pageFixture();
  let now = 0;
  const beforeReload = createPracticeClock(() => now);
  const stop = fixture.bind(beforeReload);
  now += 5000; fixture.browser.dispatchEvent(new Event('pagehide'));
  now += 60 * 60_000;
  expect(beforeReload.milliseconds()).toBe(5000);
  stop();
  const reloaded = createPracticeClock(() => now);
  const stopReloaded = fixture.bind(reloaded);
  now += 6000; stopReloaded();
  expect(reloaded.milliseconds()).toBe(6000);
  // Already-submitted checkpoints remain server-side; this clock sends only the new answer.
  expect(vi.getTimerCount()).toBe(0);
});
