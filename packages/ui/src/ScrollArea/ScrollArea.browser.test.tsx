/**
 * ScrollArea / ScrollAreaViewport behavior knobs in a real engine (computed styles; jsdom has no cascade):
 *  - `stickyHeader` reserves the sticky page header's height as scroll padding, so focus scrolled into view
 *    lands below the header (WCAG 2.4.11);
 *  - the virtualizer scroller contains overscroll by default, drops the bounce with `overscroll="none"`
 *    (the chat timeline writes scrollTop itself), never smooth-scrolls, and keeps only the library's classes
 *    and focus ring even when the virtualizer hands it a class or an `outline: none` style.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { ScrollArea } from './ScrollArea.tsx';
import { ScrollAreaViewport } from './ScrollAreaViewport.tsx';

afterEach(async () => {
  await cleanup();
});

/** A length token resolved to px in this document. */
function tokenPx(expression: string): number {
  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.inlineSize = expression;
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

const scroller = (testId: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (element === null) throw new Error(`${testId} missing`);
  return element;
};

describe('ScrollArea', () => {
  it('reserves the sticky header height as block-start scroll padding only when asked', async () => {
    const screen = await render(
      <>
        <ScrollArea label={t('gallery.lists.scrollLabel')} focusable stickyHeader>
          <p>with header</p>
        </ScrollArea>
        <ScrollArea label={t('gallery.captions.scrollArea')} focusable>
          <p>without</p>
        </ScrollArea>
      </>,
    );
    const [withHeader, without] = screen
      .getByRole('region')
      .all()
      .map((region) => region.element());
    const expected = tokenPx('calc(var(--cc-layout-header-height) + var(--cc-space-2))');
    expect(expected).toBeGreaterThan(0);
    expect(parseFloat(getComputedStyle(withHeader as Element).scrollPaddingBlockStart)).toBeCloseTo(expected, 1);
    expect(getComputedStyle(without as Element).scrollPaddingBlockStart).toBe('auto');
  });
});

describe('ScrollAreaViewport', () => {
  it('contains overscroll by default and drops it entirely with overscroll="none"', async () => {
    await render(
      <>
        <ScrollAreaViewport data-testid="default" />
        <ScrollAreaViewport data-testid="none" overscroll="none" />
      </>,
    );
    expect(getComputedStyle(scroller('default')).overscrollBehaviorY).toBe('contain');
    expect(getComputedStyle(scroller('none')).overscrollBehaviorY).toBe('none');
    for (const id of ['default', 'none']) expect(getComputedStyle(scroller(id)).scrollBehavior).toBe('auto');
  });

  it("keeps only the library's classes and focus ring, whatever the virtualizer passes", async () => {
    // Virtuoso forwards a class given to it and styles its scroller with `outline: none` at runtime.
    const virtuosoProps = { className: 'caller-class', style: { outline: 'none', height: '100%' } };
    await render(<ScrollAreaViewport data-testid="viewport" tabIndex={-1} {...virtuosoProps} />);
    const element = scroller('viewport');
    expect(element.classList.contains('caller-class')).toBe(false);
    expect(element.getAttribute('data-ui')).toBe('scroll-area');
    expect(element.style.outline).toBe('');
    expect(element.style.height).toBe('100%');
  });
});
