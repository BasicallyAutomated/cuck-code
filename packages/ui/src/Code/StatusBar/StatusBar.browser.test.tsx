/**
 * StatusBar in a real engine: its buttons are in the Tab order (text items are not) and act on Enter; on a narrow
 * screen both sides wrap instead of clipping an item.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import { StatusBar } from './StatusBar.tsx';

afterEach(async () => {
  await cleanup();
});

const label = t('gallery.codingChrome.statusBar.label');
const branch = t('gallery.codingChrome.statusBar.branch');
const before = t('gallery.actions.primary');

describe('StatusBar (real layout)', () => {
  it('tabs through its buttons only, and Enter activates one', async () => {
    const onBranch = vi.fn();
    const onMode = vi.fn();
    const screen = await render(
      <>
        <Button>{before}</Button>
        <StatusBar
          label={label}
          branch={branch}
          onBranch={onBranch}
          cursor={{ line: 3, column: 9, selected: 0 }}
          language={t('gallery.codingChrome.statusBar.language')}
          mode="acceptEdits"
          onMode={onMode}
        />
      </>,
    );
    // Tab from a known stop: in a page that has had no input yet, Firefox's first Tab did not reach the frame's
    // first control (this file ran first in its page).
    screen.getByRole('button', { name: before }).element().focus();
    await userEvent.tab();
    await expect.element(screen.getByRole('button', { name: new RegExp(branch) })).toHaveFocus();
    await userEvent.tab();
    // The cursor and language are text: the next stop is the mode.
    const mode = screen.getByRole('button', { name: new RegExp(t('ui.code.chrome.mode.acceptEdits')) });
    await expect.element(mode).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onMode).toHaveBeenCalledOnce();
    expect(onBranch).not.toHaveBeenCalled();
  });

  it('wraps on a narrow screen without clipping an item', async () => {
    const screen = await render(
      <div style={{ inlineSize: '12rem' }}>
        <StatusBar
          label={label}
          branch={branch}
          problems={{ errors: 12, warnings: 30 }}
          cursor={{ line: 1200, column: 80, selected: 400 }}
          language={t('gallery.codingChrome.statusBar.language')}
          mode="bypass"
        />
      </div>,
    );
    const bar = screen.getByRole('group', { name: label }).element();
    await expect.poll(() => bar.getBoundingClientRect().width).toBeGreaterThan(0);
    const box = bar.getBoundingClientRect();
    for (const entry of bar.querySelectorAll('[data-ui="status-bar-entry"]')) {
      const rect = entry.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(box.right + 1);
      expect(rect.left).toBeGreaterThanOrEqual(box.left - 1);
    }
    expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth + 1);
  });
});
