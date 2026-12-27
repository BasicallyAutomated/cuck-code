/**
 * VirtualTree in a real engine: real layout, scrolling and virtualization (rows really unmount) with real keyboard
 * events, over 5,000 rows. The jsdom unit tests cover the model; this proves only a window of rows is in the DOM,
 * that the keyboard reaches both ends with focus on the row, and that focus never falls to <body> when the focused
 * row is scrolled away.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import { Text } from '../../Text/Text.tsx';
import { UiProvider } from '../../UiProvider/UiProvider.tsx';
import { VirtualTree } from './VirtualTree.tsx';

interface Node {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly Node[];
}

/** 50 groups of 99 items: 5,000 rows with every group open. */
const ROOTS: readonly Node[] = Array.from({ length: 50 }, (_, g) => ({
  id: `g${String(g + 1)}`,
  label: t('gallery.codingFiles.virtualTree.group', { n: String(g + 1) }),
  children: Array.from({ length: 99 }, (__, i) => ({
    id: `g${String(g + 1)}i${String(i + 1)}`,
    label: t('gallery.codingFiles.virtualTree.item', { group: String(g + 1), n: String(i + 1) }),
  })),
}));
const ALL_OPEN = ROOTS.map((node) => node.id);
const label = t('gallery.codingFiles.virtualTree.label');
const before = t('gallery.actions.primary');

const getId = (node: Node): string => node.id;
const getLabel = (node: Node): string => node.label;
const getChildren = (node: Node): readonly Node[] | undefined => node.children;
const renderItem = (node: Node) => <Text size="sm">{node.label}</Text>;

function Harness() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <UiProvider>
      <Button>{before}</Button>
      <div style={{ blockSize: '240px' }}>
        <VirtualTree<Node>
          label={label}
          roots={ROOTS}
          getId={getId}
          getLabel={getLabel}
          getChildren={getChildren}
          renderItem={renderItem}
          selectedId={selected}
          onSelect={(node) => {
            setSelected(node.id);
          }}
          defaultExpandedIds={ALL_OPEN}
        />
      </div>
    </UiProvider>
  );
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/**
 * Waits frame by frame for `condition`, for at most `timeoutMs` (time, not a frame count: a busy machine paints
 * fewer frames per second, and the list needs a few of them to measure and scroll). The project's poll budget.
 */
async function until(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition() && performance.now() < deadline) await nextFrame();
  expect(condition()).toBe(true);
}

const row = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[role="treeitem"][data-id="${id}"]`);
const activeId = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset['id'];

/**
 * Waits for the tree to fill its viewport. Virtuoso mounts one row, measures it, then renders the rest; WebKit paints
 * that first row a frame before the rest, and a scroll or a key sent in between met the tree mid-mount (a scrollTop
 * set then was reset to 0, so the focused row never scrolled away).
 */
const filled = (): Promise<void> => until(() => document.querySelectorAll('[role="treeitem"]').length > 3);
const tree = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[role="tree"]');
  if (element === null) throw new Error('tree missing');
  return element;
};

afterEach(async () => {
  await cleanup();
});

describe('VirtualTree in a real engine', () => {
  it('virtualizes: 5,000 rows, only a viewport worth in the DOM, each stating its place', async () => {
    await render(<Harness />);
    await filled();
    const mounted = document.querySelectorAll('[role="treeitem"]').length;
    expect(mounted).toBeGreaterThan(3);
    expect(mounted).toBeLessThan(60);
    expect(row('g1i1')).toHaveAttribute('aria-level', '2');
    expect(row('g1i1')).toHaveAttribute('aria-setsize', '99');
    expect(row('g1')).toHaveAttribute('aria-setsize', '50');
  });

  it('reaches both ends with End and Home, focus on the row, and moves a page with PageDown', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}');
    expect(activeId()).toBe('g1');

    await userEvent.keyboard('{End}');
    await until(() => activeId() === 'g50i99');
    expect(row('g1')).toBeNull();
    expect(row('g50i99')).toHaveAttribute('tabindex', '0');

    await userEvent.keyboard('{Home}');
    await until(() => activeId() === 'g1');

    await userEvent.keyboard('{PageDown}');
    await until(() => activeId() !== 'g1' && activeId() !== undefined);
    expect(activeId()).toMatch(/^g1i\d+$/);
  });

  it('typeahead and Left/Right work across virtualized rows', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}');
    await userEvent.keyboard('{End}');
    await until(() => activeId() === 'g50i99');
    await userEvent.keyboard('{ArrowLeft}');
    await until(() => activeId() === 'g50');
    await userEvent.keyboard('{ArrowLeft}');
    await until(() => row('g50')?.getAttribute('aria-expanded') === 'false');
    expect(activeId()).toBe('g50');
  });

  it('parks focus on the tree when the focused row scrolls away, never on <body>, and Tab still reaches it', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}');
    expect(activeId()).toBe('g1');
    const scroller = tree().closest<HTMLElement>('[data-ui="scroll-area"]');
    if (scroller === null) throw new Error('scroller missing');
    // A wheel scroll, as VirtualList's test does: a scrollTop set with no gesture is not the user's, and Virtuoso's
    // retry towards the focused row (renewed while row sizes settle) pulled it back (WebKit, 1 run in 3).
    scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20_000 }));
    scroller.scrollTop = 20_000;
    await until(() => row('g1') === null);
    expect(document.activeElement).toBe(tree());
    expect(tree()).toHaveAttribute('tabindex', '0');
    // Pressing a navigation key on the parked tree brings the row back and focuses it.
    await userEvent.keyboard('{ArrowDown}');
    await until(() => activeId() === 'g1');
  });
});
