/**
 * WorkspaceLayout's side bar in a real engine (layout, ResizeObserver): its least width is in root ems, so it grows
 * with the text size. The accounts walks saw a tablet's side bar stay ~130 px at 200% text (its 14% start), every
 * name cut to "B…". At 100% text the same start is unchanged (8rem is ~14% of 940 px); at 200% the side bar takes
 * twice that least width, and the separator's value says so.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { t } from '../../../../../src/copy/index.ts';
import { WorkspaceLayout } from './WorkspaceLayout.tsx';

const WIDTH = 940;

beforeEach(async () => {
  await page.viewport(1024, 768);
});

afterEach(async () => {
  document.documentElement.style.removeProperty('font-size');
  await cleanup();
});

async function mount(rootFontSize: string) {
  document.documentElement.style.setProperty('font-size', rootFontSize);
  const screen = await render(
    <div style={{ inlineSize: `${String(WIDTH)}px`, blockSize: '500px' }}>
      <WorkspaceLayout
        label={t('gallery.codingWorkspace.workspaceLayout.label')}
        sidebar={<p id="side">side</p>}
        editor={<p>editor</p>}
        assistant={<p>assistant</p>}
        defaultSizes={{ sidebar: 14 }}
      />
    </div>,
  );
  const separator = screen.container.querySelector<HTMLElement>(
    `[data-ui="splitter"][aria-label="${t('ui.codeWorkspace.layout.sidebar')}"]`,
  );
  const pane = document.getElementById('side')?.parentElement;
  if (!separator || !pane) throw new Error('no side bar split');
  return { separator, pane };
}

const valueNow = (separator: HTMLElement): number => Number(separator.getAttribute('aria-valuenow'));
const widthOf = (element: HTMLElement): number => element.getBoundingClientRect().width;

describe('WorkspaceLayout side bar', () => {
  it('at 100% text a tablet’s 14% start stands, and its least width is 8rem (128 px)', async () => {
    const { separator, pane } = await mount('16px');
    await expect.poll(() => Math.abs(widthOf(pane) - 0.14 * WIDTH)).toBeLessThan(2);
    expect(valueNow(separator)).toBe(14);
    // Home: the least width (the side bar collapses only with Enter).
    separator.focus();
    await userEvent.keyboard('{Home}');
    await expect.poll(() => Math.abs(widthOf(pane) - 128)).toBeLessThan(2);
  });

  it('at 200% text the side bar starts at twice that least width (256 px), and the separator says so', async () => {
    const { separator, pane } = await mount('32px');
    await expect.poll(() => Math.abs(widthOf(pane) - 256)).toBeLessThan(2);
    expect(valueNow(separator)).toBe(Math.round((256 / WIDTH) * 100));
    separator.focus();
    await userEvent.keyboard('{Home}');
    expect(Math.abs(widthOf(pane) - 256)).toBeLessThan(2);
    // Still under the layout's cap (45%).
    expect(valueNow(separator)).toBeLessThan(45);
  });
});
