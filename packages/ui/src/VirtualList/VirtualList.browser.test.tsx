/**
 * VirtualList and ScrollArea focus behavior in a real engine: actual layout, scrolling and virtualization
 * (rows really unmount), driven by real keyboard events. The jsdom unit tests cover the logic; this proves
 * focus never falls to <body> when Virtuoso removes the focused row.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { ScrollArea } from '../ScrollArea/ScrollArea.tsx';
import { Text } from '../Text/Text.tsx';
import { UiProvider } from '../UiProvider/UiProvider.tsx';
import { VirtualList } from './VirtualList.tsx';

interface Row {
  readonly id: string;
  readonly n: number;
}

const ROWS: readonly Row[] = Array.from({ length: 500 }, (_, i) => ({ id: `r${String(i + 1)}`, n: i + 1 }));
const label = t('gallery.lists.listLabel');
const before = t('gallery.actions.primary');

function Harness() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <UiProvider>
      <Button>{before}</Button>
      <div style={{ blockSize: '240px' }} data-testid="frame">
        <VirtualList
          items={ROWS}
          getKey={(row) => row.id}
          renderItem={(row) => <Text>{t('gallery.lists.item', { n: row.n })}</Text>}
          label={label}
          selectedKey={selected}
          onActivate={(row) => {
            setSelected(row.id);
          }}
          estimateItemHeight={40}
        />
      </div>
    </UiProvider>
  );
}

/** renderItem calls per row key (stable callbacks, as a well-behaved caller passes them). */
const renderCounts = new Map<string, number>();
const getRowKey = (row: Row): string => row.id;
const countingRender = (row: Row) => {
  renderCounts.set(row.id, (renderCounts.get(row.id) ?? 0) + 1);
  return <Text>{t('gallery.lists.item', { n: row.n })}</Text>;
};

function CountingHarness() {
  return (
    <UiProvider>
      <Button>{before}</Button>
      <div style={{ blockSize: '240px' }}>
        <VirtualList
          items={ROWS}
          getKey={getRowKey}
          renderItem={countingRender}
          label={label}
          estimateItemHeight={40}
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

const listbox = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[role="listbox"]');
  if (element === null) throw new Error('listbox missing');
  return element;
};
const scroller = (): HTMLElement => {
  const element = listbox().closest<HTMLElement>('[data-ui="scroll-area"]');
  if (element === null) throw new Error('scroller missing');
  return element;
};
const option = (n: number): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[role="option"][data-key="r${String(n)}"]`);
const activeKey = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset['key'];

/**
 * Waits for the list to fill its viewport. Virtuoso mounts one row, measures it, then renders the rest; WebKit paints
 * that first row a frame before the rest, and a scroll or a key sent in between met the list mid-mount (a scrollTop set
 * then was reset to 0; a focused row was left cut off).
 */
const filled = (): Promise<void> => until(() => document.querySelectorAll('[role="option"]').length > 3);

afterEach(async () => {
  await cleanup();
});

describe('VirtualList in a real engine', () => {
  it('virtualizes: a 500-row list mounts only a viewport worth of rows', async () => {
    await render(<Harness />);
    await filled();
    const mounted = document.querySelectorAll('[role="option"]').length;
    expect(mounted).toBeGreaterThan(3);
    expect(mounted).toBeLessThan(40);
    expect(scroller()).toHaveAttribute('data-ui', 'scroll-area');
  });

  it('keyboard navigation scrolls virtualized rows into view and focuses them', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}');
    expect(activeKey()).toBe('r1');

    for (let i = 0; i < 30; i++) await userEvent.keyboard('{ArrowDown}');
    await until(() => activeKey() === 'r31');
    expect(option(31)).not.toBeNull();
    // Fully inside the scrollport (client box; 2 px for sub-pixel row heights). Focus lands first and the scroll that
    // brings the row in can finish a frame later (a loaded host read it 2 px short), so wait for it, within budget.
    const inside = (): boolean => {
      const rowBox = option(31)?.getBoundingClientRect();
      const view = scroller().getBoundingClientRect();
      return (
        rowBox !== undefined && rowBox.top >= view.top - 2 && rowBox.bottom <= view.top + scroller().clientHeight + 2
      );
    };
    await until(inside);
    expect(option(1)).toBeNull();

    await userEvent.keyboard('{End}');
    await until(() => activeKey() === 'r500');
    await userEvent.keyboard('{Home}');
    await until(() => activeKey() === 'r1');
    await userEvent.keyboard('{PageDown}');
    await until(() => Number(activeKey()?.slice(1)) > 2);
  });

  it('when the focused row scrolls away focus parks on the listbox (never <body>) and returns with the row', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}{ArrowDown}{ArrowDown}');
    await until(() => activeKey() === 'r3');

    // A wheel scroll: the focused row is virtualized away.
    scroller().dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 8000 }));
    scroller().scrollTop = 8000;
    await until(() => option(3) === null);
    expect(document.activeElement).toBe(listbox());
    expect(document.activeElement).not.toBe(document.body);
    // The listbox now holds the tab stop.
    expect(listbox()).toHaveAttribute('tabindex', '0');

    // Scrolling back remounts the row, and focus goes back to it.
    scroller().scrollTop = 0;
    await until(() => activeKey() === 'r3');
  });

  it('tabbing into the list while its active row is virtualized away brings the row back', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}{ArrowDown}{ArrowDown}{ArrowDown}');
    await until(() => activeKey() === 'r4');
    // Leave the list, then scroll it so row 4 unmounts while focus is elsewhere.
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement?.textContent).toBe(before);
    scroller().dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 8000 }));
    scroller().scrollTop = 8000;
    await until(() => option(4) === null);
    await until(() => listbox().getAttribute('tabindex') === '0');

    await userEvent.keyboard('{Tab}');
    await until(() => activeKey() === 'r4');
  });

  it('a focus move re-renders only the rows whose focus changed, not every visible row', async () => {
    await render(<CountingHarness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}');
    expect(activeKey()).toBe('r1');
    for (let i = 0; i < 3; i++) await nextFrame();
    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(4);

    renderCounts.clear();
    await userEvent.keyboard('{ArrowDown}');
    await until(() => activeKey() === 'r2');
    for (let i = 0; i < 3; i++) await nextFrame();
    expect([...renderCounts.keys()].sort()).toEqual(['r1', 'r2']);
  });

  it('Enter activates the focused row (selection follows)', async () => {
    await render(<Harness />);
    await filled();
    await userEvent.keyboard('{Tab}{Tab}{ArrowDown}{Enter}');
    await until(() => option(2)?.getAttribute('aria-selected') === 'true');
  });
});

describe('ScrollArea in a real engine', () => {
  it('a focusable ScrollArea is a named region reachable by Tab and scrolled by the keyboard', async () => {
    const regionLabel = t('gallery.lists.scrollLabel');
    await render(
      <UiProvider>
        <div style={{ blockSize: '120px', display: 'flex' }}>
          <ScrollArea label={regionLabel} focusable>
            {Array.from({ length: 40 }, (_, i) => (
              <Text key={i} as="p">
                {t('gallery.lists.scrollLine', { n: i + 1 })}
              </Text>
            ))}
          </ScrollArea>
        </div>
      </UiProvider>,
    );
    const region = document.querySelector<HTMLElement>('[role="region"]');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('aria-label', regionLabel);
    expect(region).toHaveAttribute('data-ui', 'scroll-area');
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(region);
    expect(region?.scrollTop).toBe(0);
    await userEvent.keyboard('{PageDown}');
    await until(() => (region?.scrollTop ?? 0) > 0);
  });
});
