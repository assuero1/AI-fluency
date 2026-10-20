import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ platform: { OS: 'android' }, top: 28 }));
vi.mock('react', async (original) => ({
  ...await original<typeof React>(),
  useRef: () => ({ current: null }),
  useState: () => [fixture.top, vi.fn()],
}));
vi.mock('react-native', () => ({
  Platform: fixture.platform, View: 'View', KeyboardAvoidingView: 'KeyboardAvoidingView',
  StyleSheet: { create: (styles: unknown) => styles },
}));
import { KeyboardViewport } from '../../mobile/src/components/KeyboardViewport';

function composerBottomAfterAvoidance(origin: number, keyboardY: number) {
  fixture.top = origin;
  const root = KeyboardViewport({ behavior: 'height' }) as React.ReactElement<{ children: React.ReactElement<{ keyboardVerticalOffset: number }> }>;
  const offset = root.props.children.props.keyboardVerticalOffset;
  // React Native calculates keyboard overlap with a parent-relative frame.
  const height = 700;
  const overlap = Math.max(height - (keyboardY - offset), 0);
  return origin + height - overlap;
}

describe('fixed chat composer keyboard geometry', () => {
  beforeEach(() => { vi.stubGlobal('React', React); fixture.platform.OS = 'android'; });
  it.each([0, 28, 80])('keeps the Android composer above the keyboard at origin %s', (origin) => {
    expect(composerBottomAfterAvoidance(origin, 400)).toBeLessThanOrEqual(400);
  });
  it('preserves iOS safe-area compensation', () => {
    fixture.platform.OS = 'ios';
    expect(composerBottomAfterAvoidance(44, 400)).toBe(400);
  });
});
