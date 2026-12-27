/**
 * The hub's shell fullscreen over the bridge (src/platform/hub.ts, docs/architecture/hub-build.md § Full screen inside
 * AutoHUB):
 *  - the hub's state is read from the parent on this origin only, both fields booleans (negative controls: strings, a
 *    missing field, another origin);
 *  - the toggle asks `{ on }`; an Esc asks `{ on: false }` only while it is on (negative control: off, or never said);
 *  - the toggle's offer is said at once, its end only after the grace (a remount in between says nothing), at once on
 *    `pagehide`, and said again to a page that tells its state (negative control: nothing offered, nothing said);
 *  - which Esc is free for the hub: heard in the capture phase, decided after its dispatch; none a dialog, menu or
 *    handler took (negative controls for each).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUB } from '../../../config/hub.ts';
import { createHubBridge, HUB_MESSAGE, watchFreeEscape, type HubBridgeEnvironment } from '../../../src/platform/hub.ts';

const ORIGIN = 'https://hub.example';

afterEach(() => {
  vi.useRealTimers();
});

/** A fake pair of windows: what the parent got, and a way to send the frame a message from anywhere. */
function windows() {
  const listeners = new Set<(event: MessageEvent) => void>();
  const posted: unknown[] = [];
  const parent = {
    postMessage: (message: unknown) => {
      posted.push(message);
    },
  } as unknown as Pick<Window, 'postMessage'>;
  const self = {
    addEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.delete(listener),
  } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;
  const env: HubBridgeEnvironment = {
    self,
    parent,
    origin: ORIGIN,
    parentPage: () => `${ORIGIN}/plugins/cuck`,
    framePage: () => `${ORIGIN}${HUB.frameBase}chat`,
    timeoutMs: 50,
  };
  const send = (data: unknown, origin = ORIGIN): void => {
    for (const listener of listeners) listener({ data, origin, source: parent } as MessageEvent);
  };
  return { env, posted, send };
}

const state = (on: boolean) => ({ type: HUB_MESSAGE.fullscreen, on, available: true });

describe('the hub fullscreen over the bridge', () => {
  it("reads the hub's state, asks for a change, and an Esc asks off only while it is on", () => {
    const w = windows();
    const bridge = createHubBridge(w.env);
    const seen: unknown[] = [];
    bridge.fullscreen.subscribe(() => seen.push(bridge.fullscreen.state()));
    // Asked once at start (the page's answer at the frame's load may have come before this module listened).
    expect(w.posted).toContainEqual({ type: HUB_MESSAGE.fullscreen });
    expect(bridge.fullscreen.state()).toBeNull();
    // Never said: not on, so an Esc is not the hub's.
    expect(bridge.escape()).toBe(false);
    w.send(state(true));
    // Negative controls: not booleans, a missing field, another origin.
    w.send({ type: HUB_MESSAGE.fullscreen, on: 'false', available: true });
    w.send({ type: HUB_MESSAGE.fullscreen, on: false });
    w.send(state(false), 'https://evil.example');
    // The same state again is no change.
    w.send(state(true));
    expect(seen).toEqual([{ on: true, available: true }]);

    w.posted.length = 0;
    expect(bridge.escape()).toBe(true);
    bridge.fullscreen.set(true);
    expect(w.posted).toEqual([
      { type: HUB_MESSAGE.fullscreen, on: false },
      { type: HUB_MESSAGE.fullscreen, on: true },
    ]);
    // Off: an Esc asks nothing.
    w.send(state(false));
    w.posted.length = 0;
    expect(bridge.escape()).toBe(false);
    expect(w.posted).toEqual([]);
    bridge.dispose();
  });

  it("the toggle's offer: at once, gone only after the grace, at once on pagehide, and again to a page that asks", () => {
    vi.useFakeTimers();
    const w = windows();
    const bridge = createHubBridge({ ...w.env, toggleGraceMs: 100 });
    const offers = () =>
      w.posted
        .filter((m) => (m as { type: string }).type === HUB_MESSAGE.fullscreenToggle)
        .map((m) => (m as { offered: boolean }).offered);

    // Negative control: nothing offered, a page telling its state hears nothing.
    w.send(state(false));
    expect(offers()).toEqual([]);

    const first = bridge.fullscreen.offerToggle();
    const second = bridge.fullscreen.offerToggle();
    expect(offers()).toEqual([true]);
    first();
    vi.advanceTimersByTime(500);
    expect(offers(), 'one is still on screen').toEqual([true]);
    second();
    second(); // a release counts once
    vi.advanceTimersByTime(50);
    // A page change remounts it within the grace: the hub hears nothing.
    const third = bridge.fullscreen.offerToggle();
    vi.advanceTimersByTime(500);
    expect(offers()).toEqual([true]);

    // A page that (re)tells its state hears the offer again.
    w.send(state(true));
    expect(offers()).toEqual([true, true]);

    third();
    vi.advanceTimersByTime(99);
    expect(offers()).toEqual([true, true]);
    vi.advanceTimersByTime(1);
    expect(offers(), 'gone after the grace').toEqual([true, true, false]);

    // `pagehide`: gone at once, no grace.
    bridge.fullscreen.offerToggle();
    expect(offers()).toEqual([true, true, false, true]);
    bridge.leaving();
    expect(offers()).toEqual([true, true, false, true, false]);
    bridge.dispose();
  });

  it('an Esc is free for the hub only when nothing in the app took it, decided after its whole dispatch', () => {
    vi.useFakeTimers();
    let listener: ((event: Event) => void) | undefined;
    let capture: unknown;
    const win = {
      addEventListener: (_type: string, l: (event: Event) => void, options?: unknown) => {
        listener = l;
        capture = options;
      },
      removeEventListener: () => {
        listener = undefined;
      },
    } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;
    let openPopup: string | null = null;
    const doc = {
      querySelector: (query: string) => (openPopup !== null && query.includes(openPopup) ? ({} as Element) : null),
    };
    let free = 0;
    const stop = watchFreeEscape(win, doc, () => {
      free += 1;
    });
    // Heard in the capture phase: a handler that stops the key's propagation cannot hide it.
    expect(capture).toBe(true);
    const press = (init: Partial<KeyboardEvent> = {}) => {
      const event = { key: 'Escape', isComposing: false, defaultPrevented: false, ...init };
      listener?.(event as unknown as Event);
      return event;
    };
    press();
    expect(free, 'decided only once the dispatch is over').toBe(0);
    vi.runAllTimers();
    expect(free).toBe(1);

    // Negative controls: a handler later in the dispatch took it (preventDefault), another key, composing, and a
    // dialog or a menu open when it was pressed.
    const taken = press();
    taken.defaultPrevented = true;
    press({ key: 'Enter' });
    press({ isComposing: true });
    openPopup = '[aria-modal="true"]';
    press();
    openPopup = '[role="menu"]';
    press();
    vi.runAllTimers();
    expect(free).toBe(1);

    stop();
    expect(listener).toBeUndefined();
  });
});
