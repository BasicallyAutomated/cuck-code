/**
 * SplitPane in a real engine (layout, pointer capture, ResizeObserver): the APG window splitter's keys, the
 * value it reports, token limits resolved against the measured container, a drag, collapsing, and the compact
 * layout stacking the panes.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { t } from '../../../../src/copy/index.ts';
import type { SplitPaneProps } from '../types.ts';
import { SplitPane } from './SplitPane.tsx';

// The panes are 800 px wide: wider than Vitest's default viewport (414 px), a drag would scroll the frame between
// its press and its release, and where it lands would depend on that scroll (Firefox under load ended at 46% or 90%).
beforeEach(async () => {
  await page.viewport(1024, 768);
});

afterEach(async () => {
  document.documentElement.removeAttribute('data-layout');
  await cleanup();
});

const label = t('gallery.splitPane.label');

async function mount(props: Partial<SplitPaneProps> = {}) {
  const screen = await render(
    <div style={{ inlineSize: '800px', blockSize: '300px', display: 'grid' }}>
      <SplitPane label={label} primary={<p>primary</p>} secondary={<p>secondary</p>} {...props} />
    </div>,
  );
  const separator = screen.container.querySelector<HTMLElement>('[data-ui="splitter"]');
  if (separator === null) throw new Error('no separator');
  const primary = document.getElementById(separator.getAttribute('aria-controls') ?? '');
  if (primary === null) throw new Error('aria-controls does not point at the primary pane');
  return { separator, primary };
}

const width = (element: HTMLElement): number => element.getBoundingClientRect().width;

describe('SplitPane', () => {
  it('without a secondary pane: the primary alone at full size, no separator, the same element when one opens', async () => {
    const view = (secondary: SplitPaneProps['secondary']) => (
      <div style={{ inlineSize: '800px', blockSize: '300px', display: 'grid' }}>
        <SplitPane label={label} primary={<p id="kept">primary</p>} secondary={secondary} defaultSize={60} />
      </div>
    );
    const screen = await render(view(null));
    expect(screen.container.querySelector('[data-ui="splitter"]')).toBeNull();
    const kept = document.getElementById('kept');
    const pane = kept?.parentElement;
    if (!kept || !pane) throw new Error('no primary pane');
    expect(width(pane)).toBeCloseTo(800, 0);
    await screen.rerender(view(<p>thread</p>));
    expect(screen.container.querySelector('[data-ui="splitter"]')).not.toBeNull();
    expect(document.getElementById('kept')).toBe(kept);
    expect(width(pane)).toBeCloseTo(480, 0);
  });

  it('reports its value, sizes the primary pane, and moves with arrows, Home and End', async () => {
    const onSizeChange = vi.fn();
    const { separator, primary } = await mount({ defaultSize: 40, onSizeChange, min: '20%', max: '80%' });
    expect(separator).toHaveAccessibleName(label);
    expect(separator).toHaveAttribute('aria-orientation', 'vertical');
    expect(separator).toHaveAttribute('aria-valuenow', '40');
    expect(separator).toHaveAttribute('aria-valuemin', '20');
    expect(separator).toHaveAttribute('aria-valuemax', '80');
    expect(width(primary)).toBeCloseTo(320, 0);

    separator.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(separator).toHaveAttribute('aria-valuenow', '45');
    expect(onSizeChange).toHaveBeenLastCalledWith(45);
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(separator).toHaveAttribute('aria-valuenow', '25');
    await userEvent.keyboard('{Home}');
    expect(separator).toHaveAttribute('aria-valuenow', '20');
    await userEvent.keyboard('{End}');
    expect(separator).toHaveAttribute('aria-valuenow', '80');
    expect(width(primary)).toBeCloseTo(640, 0);
  });

  it('resolves a token limit against the container (the sidebar width)', async () => {
    const { separator } = await mount({ defaultSize: 50, min: 'sidebar' });
    const probe = document.createElement('div');
    probe.style.inlineSize = 'var(--cc-layout-sidebar-width)';
    document.body.append(probe);
    const expected = Math.round((probe.getBoundingClientRect().width / 800) * 100);
    probe.remove();
    expect(expected).toBeGreaterThan(10);
    expect(separator).toHaveAttribute('aria-valuemin', String(expected));
  });

  it('Enter collapses the primary pane (hidden, value 0) and restores it', async () => {
    const { separator, primary } = await mount({ defaultSize: 35, collapsible: true });
    separator.focus();
    await userEvent.keyboard('{Enter}');
    expect(separator).toHaveAttribute('aria-valuenow', '0');
    expect(getComputedStyle(primary).display).toBe('none');
    await userEvent.keyboard('{Enter}');
    expect(separator).toHaveAttribute('aria-valuenow', '35');
    expect(getComputedStyle(primary).display).not.toBe('none');
  });

  it('a pointer drag resizes and reports at the end', async () => {
    const onSizeChange = vi.fn();
    const { separator, primary } = await mount({ defaultSize: 50, onSizeChange });
    const container = primary.parentElement;
    if (!(container instanceof HTMLElement)) throw new Error('no split container');
    // From the seam to 75% of the container. The drop point is fixed on the container, not the secondary pane's
    // middle, which moves as the drag resizes the pane.
    await userEvent.dragAndDrop(separator, container, { targetPosition: { x: 600, y: 150 } });
    await expect.poll(() => separator.getAttribute('aria-valuenow')).toBe('75');
    expect(onSizeChange).toHaveBeenLastCalledWith(75);
  });

  it('stacks the panes and hides the separator on compact layouts', async () => {
    document.documentElement.setAttribute('data-layout', 'compact');
    const { separator, primary } = await mount({ defaultSize: 30 });
    expect(getComputedStyle(separator).display).toBe('none');
    const secondary = primary.parentElement?.lastElementChild;
    if (!(secondary instanceof HTMLElement)) throw new Error('no secondary pane');
    expect(secondary.getBoundingClientRect().top).toBeGreaterThanOrEqual(primary.getBoundingClientRect().bottom - 1);
    expect(width(primary)).toBeCloseTo(800, 0);
  });

  it('withoutSecondary="unwrap": alone, the primary content is laid out by the parent; it keeps its element', async () => {
    const Host = ({ open }: { readonly open: boolean }) => (
      <div style={{ inlineSize: '800px', blockSize: '300px', display: 'flex' }}>
        <SplitPane
          label={label}
          withoutSecondary="unwrap"
          primary={<div role="group" aria-label="content" tabIndex={-1} style={{ flex: '1 1 auto' }} />}
          secondary={open ? <p>secondary</p> : null}
        />
      </div>
    );
    const screen = await render(<Host open={false} />);
    const content = screen.container.querySelector<HTMLElement>('[aria-label="content"]');
    if (content === null) throw new Error('no content');
    // A flex child of the host itself: as wide as the host.
    expect(width(content)).toBeCloseTo(800, 0);
    expect(screen.container.querySelector('[data-ui="splitter"]')).toBeNull();
    content.focus();

    await screen.rerender(<Host open />);
    expect(screen.container.querySelector('[data-ui="splitter"]')).not.toBeNull();
    expect(screen.container.querySelector('[aria-label="content"]')).toBe(content);
    expect(content).toHaveFocus();
    expect(width(content)).toBeLessThan(800);

    await screen.rerender(<Host open={false} />);
    expect(screen.container.querySelector('[aria-label="content"]')).toBe(content);
    expect(width(content)).toBeCloseTo(800, 0);
  });
});
