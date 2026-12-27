/**
 * A2.38's walk: the coding agent from the phone, at iPhone (390 × 844) and Android (412 × 915) portrait sizes:
 *  - chat first: a progress timeline (each step one line with its status), approvals as large cards whose every
 *    button is at least 44 px tall, and answering one sends that card's action;
 *  - the composer is never covered: with the on-screen keyboard simulated (the visual viewport shrinks) the view
 *    shrinks to it and the composer stays inside it, under the tab row at the top (A2.40);
 *  - changes are a file list and ONE file's diff at a time, Previous/Next moving through them;
 *  - the terminal is read only (no input anywhere), replays its scrollback and then live chunks, and scrolls with the
 *    key bar; scrolled up, new output does not pull it down until Latest.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { AgentPartAction } from '@cuckcode/chat-ui/types';
import { chunkedSource, PhoneWalk } from './phone-session.tsx';

/** A stand-in `visualViewport` the walk can shrink (Chromium's only shrinks for a real keyboard). */
class FakeViewport extends EventTarget {
  height = window.innerHeight;
  width = window.innerWidth;
  offsetTop = 0;
  offsetLeft = 0;
  pageTop = 0;
  pageLeft = 0;
  scale = 1;
  onresize = null;
  onscroll = null;
  onscrollend = null;
  setHeight(height: number): void {
    this.height = height;
    this.dispatchEvent(new Event('resize'));
  }
}

const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
afterEach(async () => {
  await cleanup();
  if (original !== undefined) Object.defineProperty(window, 'visualViewport', original);
});

function fakeViewport(): FakeViewport {
  const viewport = new FakeViewport();
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => viewport });
  return viewport;
}

const SIZES = [
  { name: 'iPhone', width: 390, height: 844 },
  { name: 'Android', width: 412, height: 915 },
] as const;

const SCROLLBACK = Array.from({ length: 400 }, (_, i) => `line ${String(i + 1)}`).join('\n');

describe.each(SIZES)('the coding agent from the phone at $name portrait (A2.38)', ({ width, height }) => {
  it('chat first: a timeline with large approval cards; the keyboard never covers the composer', async () => {
    await page.viewport(width, height);
    const viewport = fakeViewport();
    const actions: AgentPartAction[] = [];
    const { source } = chunkedSource();
    await render(<PhoneWalk actions={actions} terminal={source} scrollback="" />);

    const timeline = page.getByRole('region', { name: 'Progress' });
    await expect.element(timeline).toBeVisible();
    const text = timeline.element().textContent;
    expect(text).toContain('Fix the failing parser test');
    expect(text).toContain('Plan: 1 of 2 steps');
    expect(text).toContain('Run pnpm test parser');
    expect(text).toContain('Checkpoint: Before the fix');

    const approvals = [...document.querySelectorAll<HTMLElement>('[data-ui="phone-approval"]')];
    expect(approvals).toHaveLength(2);
    for (const card of approvals) {
      for (const button of card.querySelectorAll('button')) {
        expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        // One row of buttons at their natural width since A2.40 (UI-SPEC § 7: never a stack), each a full touch target.
        expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      }
    }
    await userEvent.click(page.getByRole('button', { name: 'Allow once' }));
    expect(actions).toContainEqual({ kind: 'permission', requestId: 'p-perm', decision: 'allow_once' });

    // The keyboard opens: the view follows the visual viewport and the composer stays in it; the tab row at the top
    // stays put (A2.40, UI-SPEC § 9.1: it no longer steps aside, nothing it covers).
    const composer = page.getByRole('textbox', { name: 'Message the agent' });
    await userEvent.click(composer);
    const open = Math.round(height * 0.55);
    viewport.setHeight(open);
    await expect
      .poll(() => document.querySelector<HTMLElement>('[data-ui="phone-session"]')?.getBoundingClientRect().height)
      .toBe(open);
    expect(composer.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(open + 0.5);
    expect(document.querySelector<HTMLElement>('[role="tablist"]')?.hidden).toBe(false);
    viewport.setHeight(height);
    await expect
      .poll(() => document.querySelector<HTMLElement>('[data-ui="phone-session"]')?.getBoundingClientRect().height)
      .toBe(height);
    for (const tab of document.querySelectorAll('[role="tab"]')) {
      expect(tab.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
  });

  it('changes: a list, then one file’s diff at a time', async () => {
    await page.viewport(width, height);
    const { source } = chunkedSource();
    await render(<PhoneWalk actions={[]} terminal={source} scrollback="" />);
    await userEvent.click(page.getByRole('button', { name: 'See the change' }));
    await expect.element(page.getByText('File 1 of 3')).toBeVisible();
    const diffs = () => [...document.querySelectorAll('[data-ui="phone-diff"]')];
    expect(diffs()).toHaveLength(1);
    expect(diffs()[0]?.textContent).toContain('new src/parse.ts');
    expect(diffs()[0]?.textContent).not.toContain('tokens.ts');
    await userEvent.click(page.getByRole('button', { name: 'Next file' }));
    await expect.element(page.getByText('File 2 of 3')).toBeVisible();
    expect(diffs()).toHaveLength(1);
    expect(diffs()[0]?.textContent).toContain('new src/tokens.ts');
    expect(diffs()[0]?.textContent).not.toContain('parse.ts');
    await userEvent.click(page.getByRole('button', { name: 'All changes' }));
    expect(diffs()).toHaveLength(0);
    expect(document.querySelector('[data-ui="phone-changes"]')?.textContent).toContain('parse.test.ts');
  });

  it('terminal: read only, scrollback then live, the key bar scrolls it, scrolled up it stays put', async () => {
    await page.viewport(width, height);
    const terminal = chunkedSource();
    await render(<PhoneWalk actions={[]} terminal={terminal.source} scrollback={SCROLLBACK} />);
    await userEvent.click(page.getByRole('tab', { name: 'Terminal' }));
    const region = page.getByRole('region', { name: 'Terminal, read only' });
    await expect.element(region).toBeVisible();
    expect(region.element().querySelectorAll('input, textarea, [contenteditable="true"]')).toHaveLength(0);
    const view = page.getByRole('region', { name: 'Terminal 1, bash' }).element();
    expect(view.textContent).toContain('line 1\n');
    // It follows: at the bottom after the scrollback, and after a live chunk.
    const atBottom = (): boolean => view.scrollHeight - view.scrollTop - view.clientHeight <= 16;
    await expect.poll(atBottom).toBe(true);
    terminal.push('\n\u001b[32mlive 1\u001b[0m');
    await expect.poll(() => view.textContent.endsWith('live 1')).toBe(true);
    expect(view.textContent).not.toContain('\u001b');
    await expect.poll(atBottom).toBe(true);

    for (const button of region.element().querySelectorAll('[role="toolbar"] button')) {
      expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    await userEvent.click(page.getByRole('button', { name: 'Top' }));
    expect(view.scrollTop).toBe(0);
    await userEvent.click(page.getByRole('button', { name: 'Page down' }));
    const afterPage = view.scrollTop;
    expect(afterPage).toBeGreaterThan(0);
    terminal.push('\nlive 2');
    await expect.poll(() => view.textContent.endsWith('live 2')).toBe(true);
    expect(view.scrollTop).toBe(afterPage); // scrolled up: new output does not pull it down
    await userEvent.click(page.getByRole('button', { name: 'Latest' }));
    expect(atBottom()).toBe(true);
  });
});
