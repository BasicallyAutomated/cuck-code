/**
 * The phone's timeline keeps its newest entry in view while it follows (2026-11-29: a chat opened on a phone landed on
 * its newest reply, then a plan's bar appeared under the timeline and the reply's end slid out of sight; a scroll event
 * of the landing, read after the entries grew again, stopped the following).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { Message } from '../types.ts';
import { ProgressTimeline } from './ProgressTimeline.tsx';
import type { TimelineEntry } from './timeline.ts';

afterEach(cleanup);

const MESSAGE: Message = {
  id: 'm1',
  conversationId: 'c1',
  role: 'user',
  content: 'fix it',
  status: 'complete',
  position: 1,
  createdAt: '2026-11-29T08:00:00.000Z',
};
const ENTRIES: readonly TimelineEntry[] = [
  { kind: 'asked', id: 'a1', message: MESSAGE, text: 'first', at: '' },
  { kind: 'asked', id: 'a2', message: MESSAGE, text: 'newest', at: '' },
];

/** A scroller's geometry, with the browser's clamping of `scrollTop` (jsdom stores any value). */
const geometry = { scrollHeight: 2_000, clientHeight: 500 };
const tops = new WeakMap<Element, number>();
const observers: { readonly callback: () => void; readonly targets: Set<Element> }[] = [];
const resized = (element: Element): void => {
  act(() => {
    for (const observer of observers) if (observer.targets.has(element)) observer.callback();
  });
};

beforeEach(() => {
  geometry.scrollHeight = 2_000;
  geometry.clientHeight = 500;
  observers.length = 0;
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => geometry.scrollHeight,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => geometry.clientHeight,
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return tops.get(this) ?? 0;
    },
    set(this: HTMLElement, value: number) {
      tops.set(this, Math.max(0, Math.min(value, geometry.scrollHeight - geometry.clientHeight)));
    },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly targets = new Set<Element>();
      constructor(callback: () => void) {
        observers.push({ callback, targets: this.targets });
      }
      observe(element: Element) {
        this.targets.add(element);
      }
      unobserve(element: Element) {
        this.targets.delete(element);
      }
      disconnect() {
        this.targets.clear();
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ['scrollHeight', 'clientHeight', 'scrollTop'] as const)
    Reflect.deleteProperty(HTMLElement.prototype, name);
});

function opened(): HTMLElement {
  render(<ProgressTimeline entries={ENTRIES} onAction={() => undefined} />);
  return screen.getByRole('region', { name: t('ui.chat.phone.timeline.label') });
}

describe('ProgressTimeline keeps its newest entry in view', () => {
  it('when its box shrinks under something that appears below it', () => {
    const region = opened();
    expect(region.scrollTop).toBe(1_500);
    geometry.clientHeight = 400;
    resized(region);
    expect(region.scrollTop).toBe(1_600);
  });

  it('when an entry grows, even after a late scroll event of its own move; never after the person scrolled up', () => {
    const region = opened();
    const list = region.querySelector('ol');
    if (list === null) throw new Error('no list');
    geometry.scrollHeight = 2_600;
    resized(list);
    expect(region.scrollTop).toBe(2_100);
    geometry.scrollHeight = 3_200;
    fireEvent.scroll(region);
    resized(list);
    expect(region.scrollTop).toBe(2_700);
    region.scrollTop = 1_000;
    fireEvent.scroll(region);
    geometry.scrollHeight = 3_800;
    resized(list);
    expect(region.scrollTop).toBe(1_000);
  });
});
