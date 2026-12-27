/**
 * ChatTranscript (one-chat step 13b): a feed of articles on the one engine, short or long (the following, "Jump to
 * latest" and the keys are the engine's: ChatTranscript.browser.test.tsx, tests/browser/chat/scroll.test.tsx).
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ChatTranscript } from './ChatTranscript.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.agentTranscript.label');

describe('ChatTranscript', () => {
  it('is a keyboard-scrollable region holding a feed named by its label, one article per row', () => {
    render(
      <ChatTranscript label={label} following>
        <p key="a">first turn</p>
        <p key="b">second turn</p>
      </ChatTranscript>,
    );
    const region = screen.getByRole('region', { name: label });
    expect(region).toHaveAttribute('tabindex', '0');
    const feed = screen.getByRole('feed', { name: label });
    expect(region).toContainElement(feed);
    expect(feed).toHaveAttribute('aria-busy', 'true');
    const articles = screen.getAllByRole('article');
    expect(articles.map((article) => article.getAttribute('aria-posinset'))).toEqual(['1', '2']);
    expect(articles.every((article) => article.getAttribute('aria-setsize') === '2')).toBe(true);
    expect(articles[1]).toContainElement(screen.getByText('second turn'));
    // Not a live region: arriving content is never announced from here.
    expect(region.closest('[aria-live]')).toBeNull();
  });

  it('shows the empty state instead of the turns while empty', () => {
    render(
      <ChatTranscript label={label} isEmpty empty={<p>nothing yet</p>}>
        <p>hidden turn</p>
      </ChatTranscript>,
    );
    expect(screen.getByText('nothing yet')).toBeInTheDocument();
    expect(screen.queryByText('hidden turn')).toBeNull();
    expect(screen.queryByRole('feed')).toBeNull();
  });

  describe('a long transcript (2026-11-29: a session of 200 messages and 1,700 tool cards mounted them all)', () => {
    /** Turn rows as the Code tab gives them: one keyed element per message. */
    const turns = (from: number, to: number): ReactNode[] =>
      Array.from({ length: to - from }, (_, i) => (
        <p key={`turn-${String(from + i)}`} data-testid="turn">
          turn {from + i}
        </p>
      ));
    // Virtuoso measures with ResizeObserver (jsdom has none; the transcript then renders every row), and moves its
    // scroller with scrollBy when rows are put before the view (jsdom has none either). The long form is the one
    // engine (./TranscriptFeed.tsx): its scroller needs a height before it renders rows (jsdom lays out nothing).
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
    /** The engine renders its rows a moment after it mounts (Virtuoso settles first). */
    const rendered = (): Promise<HTMLElement[]> =>
      waitFor(() => {
        const mounted = screen.getAllByTestId('turn');
        expect(mounted.length).toBeGreaterThan(0);
        return mounted;
      });
    const inViewport = (children: ReactNode, header?: ReactNode, onStartReached?: () => void) => (
      <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 60 }}>
        <ChatTranscript
          label={label}
          {...(header === undefined ? {} : { header })}
          {...(onStartReached === undefined ? {} : { onStartReached })}
        >
          {children}
        </ChatTranscript>
      </VirtuosoMockContext.Provider>
    );

    it('renders only the rows near the view, as articles of one feed (the newest at the end: the browser test)', async () => {
      render(inViewport(turns(0, 3_400)));
      const mounted = await rendered();
      // A viewport of ten rows and its overscan, never the 3,400.
      expect(mounted.length).toBeLessThan(60);
      const shown = mounted[0];
      const at = Number(shown?.textContent.replace('turn ', ''));
      const article = shown?.closest('article');
      expect(article).toHaveAttribute('aria-posinset', String(at + 1));
      expect(article).toHaveAttribute('aria-setsize', '3400');
      // The feed: Virtuoso keeps it hidden until it has positioned (jsdom never lays it out).
      const feed = document.querySelector('[role="feed"]');
      expect(feed).toHaveAttribute('aria-label', label);
      expect(feed).toContainElement(article ?? null);
      expect(screen.getByRole('region', { name: label })).toContainElement(article ?? null);
    });

    it('runs on the one engine every chat runs on (TranscriptFeed: its own scroller is the region)', async () => {
      render(inViewport(turns(0, 200)));
      await rendered();
      expect(screen.getByRole('region', { name: label })).toHaveAttribute('data-virtuoso-scroller', 'true');
    });

    it('runs a short transcript on that same engine too, the header above it (one-chat step 16)', async () => {
      render(inViewport(turns(0, 20), <p>edge</p>));
      await rendered();
      expect(screen.getByRole('region', { name: label })).toHaveAttribute('data-virtuoso-scroller', 'true');
      expect(screen.getByText('edge')).toBeInTheDocument();
      // The history's edge is outside the feed (its own controls, not a row).
      expect(document.querySelector('[role="feed"]')).not.toContainElement(screen.getByText('edge'));
      expect(document.querySelector('article')).toHaveAttribute('aria-setsize', '20');
    });

    it('keeps its rows when older ones are put before them, and asks for more near the top', async () => {
      const onStartReached = vi.fn();
      const view = render(inViewport(turns(100, 400), <p>edge</p>, onStartReached));
      const before = (await rendered()).map((one) => one.textContent);
      view.rerender(inViewport(turns(0, 400), <p>edge</p>, onStartReached));
      // The view stays on the rows it showed (they were not pushed out by the 100 put before them).
      await waitFor(() => {
        expect(screen.getAllByTestId('turn').map((one) => one.textContent)).toEqual(before);
      });
      expect(screen.getAllByTestId('turn').length).toBeLessThan(60);
      expect(screen.getByText('edge')).toBeInTheDocument();
      const region = screen.getByRole('region', { name: label });
      act(() => {
        fireEvent.wheel(region, { deltaY: -600 });
        region.scrollTop = 0;
        fireEvent.scroll(region);
      });
      await waitFor(() => {
        expect(onStartReached).toHaveBeenCalled();
      });
    });
  });
});
