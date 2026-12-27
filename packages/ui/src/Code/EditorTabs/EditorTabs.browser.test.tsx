/**
 * EditorTabs in a real engine: the strip really overflows (the "Open editors" menu appears only then, and lists
 * every tab), a tab chosen from the menu scrolls into view, and real keys move focus and close tabs.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import type { EditorTab } from '../../types.ts';
import { UiProvider } from '../../UiProvider/UiProvider.tsx';
import { EditorTabs } from './EditorTabs.tsx';

afterEach(async () => {
  await cleanup();
});

const label = t('gallery.codingChrome.editorTabs.label');
const openEditors = t('ui.code.chrome.tabs.openEditors');
const name = t('gallery.codingChrome.editorTabs.math');

/** Twenty tabs: more than a 20rem strip fits (each tab alone fits it). */
const MANY: readonly EditorTab[] = Array.from({ length: 20 }, (_, index) => ({
  id: `tab-${String(index)}`,
  title: `${String(index)}-${name}`,
  icon: 'fileCode',
}));

function Harness({
  tabs,
  width,
  onSelect,
}: {
  tabs: readonly EditorTab[];
  width: string;
  onSelect?: (id: string) => void;
}) {
  const [list, setList] = useState(tabs);
  const [active, setActive] = useState<string | null>(tabs[0]?.id ?? null);
  return (
    <UiProvider>
      <div style={{ inlineSize: width, blockSize: '10rem' }}>
        <EditorTabs
          label={label}
          tabs={list}
          activeId={active}
          onSelect={(id) => {
            onSelect?.(id);
            setActive(id);
          }}
          onClose={(id) => {
            setList((current) => current.filter((tab) => tab.id !== id));
          }}
        >
          {active}
        </EditorTabs>
      </div>
    </UiProvider>
  );
}

describe('EditorTabs (real layout)', () => {
  it('offers the "Open editors" menu only while the tabs overflow, and reveals a tab chosen there', async () => {
    const onSelect = vi.fn();
    const screen = await render(<Harness tabs={MANY} width="20rem" onSelect={onSelect} />);
    const menuButton = screen.getByRole('button', { name: openEditors });
    await expect.element(menuButton).toBeVisible();
    await userEvent.click(menuButton);
    const items = screen.getByRole('menuitem');
    await expect.poll(() => items.elements().length).toBe(MANY.length);
    await userEvent.click(screen.getByRole('menuitem', { name: `19-${name}` }));
    expect(onSelect).toHaveBeenLastCalledWith('tab-19');

    // The chosen tab is scrolled into the strip's view.
    const strip = screen.getByRole('tablist', { name: label }).element();
    const lastTab = screen.getByRole('tab', { name: new RegExp('^19-') }).element();
    await expect
      .poll(() => {
        const box = strip.getBoundingClientRect();
        const tab = lastTab.getBoundingClientRect();
        return tab.left >= box.left - 1 && tab.right <= box.right + 1;
      })
      .toBe(true);
  });

  it('reveals the active tab by scrolling the strip only, never the page around it', async () => {
    // A page that scrolls, with the editor below its fold, and the active tab at the strip's far end.
    const page = document.createElement('div');
    page.style.cssText = 'block-size: 200px; overflow-y: auto';
    document.body.append(page);
    const spacer = document.createElement('div');
    spacer.style.blockSize = '2000px';
    page.append(spacer);
    const host = document.createElement('div');
    page.append(host);
    const last = MANY.at(-1);
    if (last === undefined) throw new Error('no tabs');
    const screen = await render(
      <UiProvider>
        <div style={{ inlineSize: '20rem' }}>
          <EditorTabs label={label} tabs={MANY} activeId={last.id} onSelect={vi.fn()} onClose={vi.fn()}>
            {null}
          </EditorTabs>
        </div>
      </UiProvider>,
      { container: host },
    );
    const strip = screen.getByRole('tablist', { name: label }).element();
    await expect.poll(() => strip.scrollLeft).not.toBe(0);
    expect(page.scrollTop).toBe(0);
    page.remove();
  });

  it('shows no menu when the tabs fit', async () => {
    const screen = await render(<Harness tabs={MANY.slice(0, 1)} width="20rem" />);
    await expect.element(screen.getByRole('tab')).toBeVisible();
    expect(screen.getByRole('button', { name: openEditors }).elements()).toHaveLength(0);
  });

  it('moves focus with real arrow keys and closes with Delete, focus staying in the strip', async () => {
    const screen = await render(<Harness tabs={MANY.slice(0, 3)} width="25rem" />);
    const first = screen.getByRole('tab', { name: new RegExp('^0-') });
    await userEvent.click(first);
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(screen.getByRole('tab', { name: new RegExp('^1-') })).toHaveFocus();
    await userEvent.keyboard('{Delete}');
    await expect.poll(() => screen.getByRole('tab').elements().length).toBe(2);
    await expect.element(screen.getByRole('tab', { name: new RegExp('^2-') })).toHaveFocus();
  });
});
