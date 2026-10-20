import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTO_ADVANCE_MS,
  createNewWordsAdvanceController,
} from '../../mobile/src/features/words/useNewWordsAdvance';

describe('mobile new words coordinated advance', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for real audio end after the four-second timer and advances exactly once', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.audioStarted(false);
    controller.schedule();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    expect(advance).not.toHaveBeenCalled();

    controller.audioEnded();
    controller.audioEnded();
    expect(advance).toHaveBeenCalledTimes(1);
  });

  it('cancels completion when the user exits before the timer', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.schedule();
    controller.cancel();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    expect(advance).not.toHaveBeenCalled();
  });

  it('ignores a late audio callback after abandon', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.audioStarted(false);
    controller.schedule();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    controller.cancel();
    controller.audioEnded();
    expect(advance).not.toHaveBeenCalled();
  });

  it('replay cancels the old timer and starts a fresh four-second window after audio ends', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.schedule();
    vi.advanceTimersByTime(3_000);
    controller.replayRequested();
    controller.replayStarted();
    vi.advanceTimersByTime(2_000);
    expect(advance).not.toHaveBeenCalled();
    controller.audioEnded();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS - 1);
    expect(advance).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(advance).toHaveBeenCalledTimes(1);
  });

  it('does not arm or consume completion when replay happens before judgment', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.audioStarted(false);
    controller.audioEnded(); // autoplay end
    controller.replayRequested();
    controller.replayStarted();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    controller.audioEnded();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    expect(advance).not.toHaveBeenCalled();

    controller.schedule(); // judgment arrives after the replay window
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    expect(advance).toHaveBeenCalledTimes(1);
  });

  it('releases a timer waiting on audio when playback is explicitly interrupted', () => {
    const advance = vi.fn();
    const controller = createNewWordsAdvanceController(advance);

    controller.begin();
    controller.audioStarted(false);
    controller.schedule();
    vi.advanceTimersByTime(AUTO_ADVANCE_MS);
    expect(advance).not.toHaveBeenCalled();
    controller.audioInterrupted();
    expect(advance).toHaveBeenCalledTimes(1);
  });
});
