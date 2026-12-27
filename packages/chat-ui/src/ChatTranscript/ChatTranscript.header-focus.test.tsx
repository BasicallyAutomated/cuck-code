/**
 * ChatTranscript's header and focus (e2e: tests/e2e/chat/keyboard.spec.ts › history edge, paging.spec.ts › keyboard
 * only): "Jump to latest" steps aside while focus is in the header (it could cover its "Load earlier" or Retry), and a
 * focused header control that goes away with nothing in its place hands focus to the first row, never to <body>.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { ChatTranscript } from './ChatTranscript.tsx';

const loadEarlier = 'Load earlier' as CopyText;

afterEach(cleanup);

const label = t('gallery.codingWorkspace.agentTranscript.label');
const jumpLabel = t('ui.chat.phone.latest');

const turns = (count: number): ReactNode[] =>
  Array.from({ length: count }, (_, i) => (
    <p key={`turn-${String(i)}`} data-testid="turn">
      turn {i}
    </p>
  ));

const view = (header: ReactNode) => (
  <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 60 }}>
    <ChatTranscript label={label} header={header}>
      {turns(20)}
    </ChatTranscript>
  </VirtuosoMockContext.Provider>
);

describe('ChatTranscript › the header and focus', () => {
  // The engine (Virtuoso) measures with ResizeObserver and needs a scroller height (jsdom lays out nothing).
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value(this: HTMLElement, options: ScrollToOptions) {
        this.scrollTop = options.top ?? this.scrollTop;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollBy', {
      configurable: true,
      value(this: HTMLElement, options: ScrollToOptions) {
        this.scrollTop += options.top ?? 0;
      },
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollBy');
    Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  });

  const rows = (): Promise<HTMLElement[]> =>
    waitFor(() => {
      const mounted = screen.getAllByTestId('turn');
      expect(mounted.length).toBeGreaterThan(0);
      return mounted;
    });

  it('"Jump to latest" steps aside while focus is in the header, and is back once focus is on a row', async () => {
    render(view(<Button>{loadEarlier}</Button>));
    await rows();
    // Focus moving up to the header leaves the newest row: not following any more …
    act(() => {
      screen.getByRole('button', { name: 'Load earlier' }).focus();
    });
    // … but the control that offers the way back stays out of the way while the header has focus.
    expect(screen.queryByRole('button', { name: jumpLabel })).toBeNull();
    act(() => {
      // (Virtuoso keeps the list hidden until it has positioned, which jsdom never lays out: read from the DOM.)
      document.querySelector<HTMLElement>('article')?.focus();
    });
    expect(screen.getByRole('button', { name: jumpLabel })).toBeInTheDocument();
  });

  it('hands focus to the first row when the focused header control goes away with nothing in its place', async () => {
    const page = render(view(<Button>{loadEarlier}</Button>));
    await rows();
    act(() => {
      screen.getByRole('button', { name: 'Load earlier' }).focus();
    });
    // The start of the history is loaded: the edge has nothing to offer any more.
    page.rerender(view(<span>start</span>));
    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute('aria-posinset', '1');
    });
  });

  it('leaves focus alone when it moved on from the header before its control went away', async () => {
    const page = render(view(<Button>{loadEarlier}</Button>));
    await rows();
    act(() => {
      screen.getByRole('button', { name: 'Load earlier' }).focus();
    });
    const outside = document.createElement('button');
    document.body.append(outside);
    act(() => {
      outside.focus();
    });
    page.rerender(view(<span>start</span>));
    await act(() => Promise.resolve());
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
