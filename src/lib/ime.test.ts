import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCompositionTracker, isImeComposing } from './ime.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('isImeComposing', () => {
  it('is false for an ordinary Enter', () => {
    expect(isImeComposing(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13 }))).toBe(false);
    expect(isImeComposing(new KeyboardEvent('keydown', { key: 'Enter' }), { current: false })).toBe(false);
  });

  it('honours isComposing (Chromium/Firefox ordering)', () => {
    expect(isImeComposing(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(true);
  });

  it('catches the WebKit ordering: committing keydown after compositionend with isComposing false', () => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: false });
    expect(event.isComposing).toBe(false);
    expect(isImeComposing(event)).toBe(true);
  });

  it('catches Escape cancelling a candidate window (keyCode 229)', () => {
    expect(isImeComposing({ isComposing: false, keyCode: 229 })).toBe(true);
  });

  it('honours the composition flag when the event itself reports nothing', () => {
    expect(isImeComposing({ isComposing: false, keyCode: 13 }, { current: true })).toBe(true);
  });

  it("reads isComposing from React's nativeEvent", () => {
    expect(isImeComposing({ keyCode: 13, nativeEvent: { isComposing: true } })).toBe(true);
    expect(isImeComposing({ keyCode: 13, nativeEvent: { isComposing: false } })).toBe(false);
  });
});

describe('createCompositionTracker', () => {
  it('stays set until the macrotask after compositionend, covering the late WebKit keydown', () => {
    vi.useFakeTimers();
    const tracker = createCompositionTracker();
    expect(tracker.ref.current).toBe(false);
    tracker.onCompositionStart();
    expect(tracker.ref.current).toBe(true);
    tracker.onCompositionEnd();
    // The committing keydown is dispatched synchronously after compositionend in WebKit.
    expect(isImeComposing({ isComposing: false, keyCode: 13 }, tracker.ref)).toBe(true);
    vi.advanceTimersByTime(0);
    expect(tracker.ref.current).toBe(false);
  });

  it('a new composition cancels the pending clear', () => {
    vi.useFakeTimers();
    const tracker = createCompositionTracker();
    tracker.onCompositionStart();
    tracker.onCompositionEnd();
    tracker.onCompositionStart();
    vi.advanceTimersByTime(10);
    expect(tracker.ref.current).toBe(true);
  });

  it('dispose() clears the flag and the pending timer', () => {
    vi.useFakeTimers();
    const tracker = createCompositionTracker();
    tracker.onCompositionStart();
    tracker.onCompositionEnd();
    tracker.dispose();
    expect(tracker.ref.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
