import { describe, expect, it } from 'vitest';
import { keyboardFrame } from '../../../src/app/shell/keyboard-frame.ts';

// A portrait iPhone: the layout viewport is 844 high whatever the keyboard does (iOS Safari shrinks only the visual one).
const view = (height: number, offsetTop = 0, scale = 1) => ({ height, offsetTop, scale });

describe('keyboardFrame (2026-11-30: the composer stayed under the keyboard)', () => {
  it('nothing covers the screen: the whole viewport (no keyboard, a hardware keyboard, no visualViewport)', () => {
    expect(keyboardFrame(view(844), 844)).toBeNull();
    expect(keyboardFrame(view(843.5), 844)).toBeNull();
    expect(keyboardFrame(null, 844)).toBeNull();
    expect(keyboardFrame(view(900), 844), 'more is visible, never less').toBeNull();
  });

  it('the keyboard up: what the screen shows, where the browser panned it to', () => {
    expect(keyboardFrame(view(506), 844)).toEqual({ top: 0, height: 506 });
    expect(keyboardFrame(view(462), 844), 'the predictive bar').toEqual({ top: 0, height: 462 });
    expect(keyboardFrame(view(506, 338), 844)).toEqual({ top: 338, height: 506 });
    expect(keyboardFrame(view(506, -12), 844), 'a rubber-band is no pan').toEqual({ top: 0, height: 506 });
  });

  it('pinch-zoomed: never (a zoomed visual viewport is smaller too)', () => {
    expect(keyboardFrame(view(422, 0, 2), 844)).toBeNull();
    expect(keyboardFrame(view(300, 200, 1.5), 844)).toBeNull();
  });
});
