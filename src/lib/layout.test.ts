import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LAYOUT_ATTRIBUTE,
  applyLayout,
  computeLayout,
  createLayoutController,
  layoutQueries,
  subscribeLayout,
  textScale,
  type LayoutBreakpoints,
} from './layout.ts';

const BREAKPOINTS: LayoutBreakpoints = { medium: 600, expanded: 1024 };

/** matchMedia double driven by a mutable viewport width; only `(min-width: Npx)` queries. */
function fakeViewport(initialWidth: number) {
  let width = initialWidth;
  const lists: { min: number; matches: boolean; listeners: Set<() => void> }[] = [];
  const matchMedia = vi.fn((query: string) => {
    const min = Number(/\(min-width: (\d+)px\)/.exec(query)?.[1]);
    const list = { min, matches: width >= min, listeners: new Set<() => void>() };
    lists.push(list);
    return {
      get matches() {
        return list.matches;
      },
      addEventListener: (_type: 'change', listener: () => void) => list.listeners.add(listener),
      removeEventListener: (_type: 'change', listener: () => void) => list.listeners.delete(listener),
    };
  });
  return {
    matchMedia,
    listenerCount: () => lists.reduce((sum, list) => sum + list.listeners.size, 0),
    resize(next: number) {
      width = next;
      for (const list of lists) {
        const matches = width >= list.min;
        if (matches === list.matches) continue;
        list.matches = matches;
        for (const listener of [...list.listeners]) listener();
      }
    },
  };
}

afterEach(() => {
  document.documentElement.removeAttribute(LAYOUT_ATTRIBUTE);
  vi.unstubAllGlobals();
});

describe('computeLayout', () => {
  it.each([
    [0, 'compact'],
    [599, 'compact'],
    [599.5, 'compact'],
    [600, 'medium'],
    [1023, 'medium'],
    [1024, 'expanded'],
    [4000, 'expanded'],
  ] as const)('%d px → %s (compact < medium ≤ w < expanded ≤ w)', (width, expected) => {
    expect(computeLayout(width, BREAKPOINTS)).toBe(expected);
  });
});

describe('text scale', () => {
  it('scales the breakpoints with the root font size (200% text: 1280 px is medium)', () => {
    expect(computeLayout(1280, BREAKPOINTS, 2)).toBe('medium');
    expect(computeLayout(2048, BREAKPOINTS, 2)).toBe('expanded');
    expect(computeLayout(1199, BREAKPOINTS, 2)).toBe('compact');
    expect(layoutQueries(BREAKPOINTS, 1.25)).toEqual({ medium: '(min-width: 750px)', expanded: '(min-width: 1280px)' });
  });

  it('reads the scale from the root font size (1 when unreadable)', () => {
    const element = document.createElement('div');
    document.body.append(element);
    element.style.setProperty('font-size', '32px');
    expect(textScale(element)).toBe(2);
    element.style.setProperty('font-size', '20px');
    expect(textScale(element)).toBe(1.25);
    element.remove();
    expect(textScale(null)).toBe(1);
  });

  it('rebuilds its queries when the text scale changes', () => {
    const viewport = fakeViewport(1280);
    let scale = 1;
    let changed: () => void = () => undefined;
    const stop = vi.fn();
    const controller = createLayoutController(BREAKPOINTS, {
      matchMedia: viewport.matchMedia,
      scale: () => scale,
      observeScale: (onChange) => {
        changed = onChange;
        return stop;
      },
    });
    expect(controller.getSnapshot()).toBe('expanded');
    const listener = vi.fn();
    controller.subscribe(listener);
    scale = 2;
    changed();
    expect(viewport.matchMedia).toHaveBeenCalledWith('(min-width: 2048px)');
    expect(controller.getSnapshot()).toBe('medium');
    expect(document.documentElement.dataset['layout']).toBe('medium');
    expect(listener).toHaveBeenCalledTimes(1);
    // The old queries no longer drive it: 1300 px was expanded at 100%, and is medium at 200%.
    viewport.resize(1300);
    expect(controller.getSnapshot()).toBe('medium');
    viewport.resize(1100);
    expect(controller.getSnapshot()).toBe('compact');
    controller.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(viewport.listenerCount()).toBe(0);
  });
});

describe('layoutQueries / applyLayout', () => {
  it('builds min-width queries matching computeLayout', () => {
    expect(layoutQueries(BREAKPOINTS)).toEqual({ medium: '(min-width: 600px)', expanded: '(min-width: 1024px)' });
  });

  it('writes data-layout on <html> by default', () => {
    applyLayout('medium');
    expect(document.documentElement.getAttribute('data-layout')).toBe('medium');
    const element = document.createElement('div');
    applyLayout('compact', element);
    expect(element.dataset['layout']).toBe('compact');
  });
});

describe('createLayoutController', () => {
  it('applies the initial class and tracks breakpoint crossings via matchMedia', () => {
    const viewport = fakeViewport(800);
    const controller = createLayoutController(BREAKPOINTS, { matchMedia: viewport.matchMedia });
    expect(viewport.matchMedia).toHaveBeenCalledWith('(min-width: 600px)');
    expect(viewport.matchMedia).toHaveBeenCalledWith('(min-width: 1024px)');
    expect(controller.getSnapshot()).toBe('medium');
    expect(document.documentElement.dataset['layout']).toBe('medium');

    const listener = vi.fn();
    controller.subscribe(listener);
    viewport.resize(1200);
    expect(controller.getSnapshot()).toBe('expanded');
    expect(document.documentElement.dataset['layout']).toBe('expanded');
    viewport.resize(320);
    expect(controller.getSnapshot()).toBe('compact');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('notifies once per class change even when both queries flip', () => {
    const viewport = fakeViewport(1200);
    const controller = createLayoutController(BREAKPOINTS, { matchMedia: viewport.matchMedia });
    const listener = vi.fn();
    controller.subscribe(listener);
    viewport.resize(300);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toBe('compact');
  });

  it('can skip the attribute (root: null) and unsubscribes cleanly', () => {
    const viewport = fakeViewport(300);
    const controller = createLayoutController(BREAKPOINTS, { matchMedia: viewport.matchMedia, root: null });
    expect(document.documentElement.hasAttribute('data-layout')).toBe(false);
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    unsubscribe();
    viewport.resize(700);
    expect(listener).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toBe('medium');
    controller.dispose();
    expect(viewport.listenerCount()).toBe(0);
  });

  it('uses window.matchMedia when not injected', () => {
    const viewport = fakeViewport(1100);
    vi.stubGlobal('matchMedia', viewport.matchMedia);
    const controller = createLayoutController(BREAKPOINTS);
    expect(controller.getSnapshot()).toBe('expanded');
    controller.dispose();
  });

  it('falls back to resize + innerWidth without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    vi.stubGlobal('innerWidth', 500);
    const controller = createLayoutController(BREAKPOINTS);
    expect(controller.getSnapshot()).toBe('compact');
    const listener = vi.fn();
    controller.subscribe(listener);
    vi.stubGlobal('innerWidth', 700);
    window.dispatchEvent(new Event('resize'));
    expect(controller.getSnapshot()).toBe('medium');
    expect(document.documentElement.dataset['layout']).toBe('medium');
    window.dispatchEvent(new Event('resize'));
    expect(listener).toHaveBeenCalledTimes(1);
    controller.dispose();
    vi.stubGlobal('innerWidth', 1500);
    window.dispatchEvent(new Event('resize'));
    expect(controller.getSnapshot()).toBe('medium');
  });
});

describe('subscribeLayout', () => {
  it('applies data-layout and reports each new class until stopped', () => {
    const viewport = fakeViewport(320);
    const seen: string[] = [];
    const stop = subscribeLayout(BREAKPOINTS, (layout) => seen.push(layout), { matchMedia: viewport.matchMedia });
    expect(document.documentElement.dataset['layout']).toBe('compact');
    viewport.resize(640);
    viewport.resize(1280);
    stop();
    viewport.resize(320);
    expect(seen).toEqual(['medium', 'expanded']);
    expect(viewport.listenerCount()).toBe(0);
  });
});
