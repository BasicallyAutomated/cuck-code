/**
 * Terminal with the real xterm.js in a real engine:
 *  - it styles itself without a single <style> element (the CSP rewrite of tools/vite-plugin-csp-styles applies to
 *    Vitest's optimized xterm, as it does to the build): the app's CSP would block one;
 *  - output reaches the screen and the screen reader's buffer; typing reaches onInput; a resize reaches onResize;
 *  - the theme is the brand's (the screen's background is the code surface token);
 *  - Ctrl+Shift+C copies the selection through the UiHost; an OSC 8 link opens through the UiHost;
 *  - Ctrl+V pastes (the browser's paste, never ^V to the program), and text inserted with no key (an input method's
 *    commit, a phone keyboard) reaches onInput once, in screen-reader mode too (2026-11-23: the Claude sign-in
 *    terminal took neither a pasted code nor that typing).
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { createRef, useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import type { TerminalHandle, UiHost } from '../../types.ts';
import { UiHostContext } from '../../UiProvider/host.ts';
import { Terminal } from './Terminal.tsx';

afterEach(async () => {
  await cleanup();
});

const LABEL = t('gallery.codingTerminal.terminal.label');

function host(): UiHost & { copyText: ReturnType<typeof vi.fn>; openExternal: ReturnType<typeof vi.fn> } {
  return {
    copyText: vi.fn<UiHost['copyText']>(() => Promise.resolve(true)),
    openExternal: vi.fn<UiHost['openExternal']>(() => Promise.resolve(true)),
  };
}

/** Resolves once xterm has opened in the terminal's box. */
async function opened(container: HTMLElement): Promise<HTMLElement> {
  await expect.poll(() => container.querySelector('.xterm-screen'), { timeout: 15_000 }).not.toBeNull();
  const screen = container.querySelector<HTMLElement>('.xterm');
  if (screen === null) throw new Error('xterm missing');
  return screen;
}

const rowsText = (container: HTMLElement): string => container.querySelector('.xterm-rows')?.textContent ?? '';

/** The screen row showing `text` (xterm draws some spaces as no-break spaces, a link's among them). */
function rowWith(rows: HTMLElement | null, text: string): HTMLElement {
  const row = [...(rows?.children ?? [])].find((candidate) =>
    candidate.textContent.replaceAll('\u00a0', ' ').includes(text),
  );
  if (!(row instanceof HTMLElement)) throw new Error(`no row shows "${text}"`);
  return row;
}

/** xterm's screen: it takes the pointer (its rows do not). */
function screenElement(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('.xterm-screen');
  if (element === null) throw new Error('xterm screen missing');
  return element;
}

/** A point a few px into `row`, relative to the screen element (where the pointer goes). */
function at(container: HTMLElement, row: HTMLElement): { x: number; y: number } {
  const screenBox = screenElement(container).getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  return { x: rowBox.left - screenBox.left + 6, y: rowBox.top - screenBox.top + rowBox.height / 2 };
}

describe('Terminal (xterm.js)', () => {
  it('styles itself on constructed sheets, never a <style> element', async () => {
    // Vite's dev server injects each imported stylesheet as a <style data-vite-dev-id> (xterm.css among them; a
    // build links it instead): only the styles xterm writes at run time must not become <style> elements.
    const runtimeStyles = () => document.querySelectorAll('style:not([data-vite-dev-id])').length;
    const before = runtimeStyles();
    const adoptedBefore = document.adoptedStyleSheets.length;
    const { container } = await render(
      <div style={{ blockSize: '12rem' }}>
        <Terminal label={LABEL} initialOutput="hello" />
      </div>,
    );
    await opened(container);
    expect(container.querySelectorAll('style')).toHaveLength(0);
    expect(runtimeStyles()).toBe(before);
    expect(document.adoptedStyleSheets.length).toBeGreaterThan(adoptedBefore);
    // xterm's theme rule (an adopted sheet) colours the rows with the brand's code ink.
    const rows = container.querySelector('.xterm-rows');
    expect(rows).not.toBeNull();
    const ink = document.createElement('span');
    ink.style.color = 'var(--cc-color-code-fg)';
    container.appendChild(ink);
    expect(getComputedStyle(rows ?? container).color).toBe(getComputedStyle(ink).color);
    ink.remove();
  });

  it('writes output, sends typing, reports its size, and wears the brand theme', async () => {
    const onInput = vi.fn();
    const onResize = vi.fn();
    const ref = createRef<TerminalHandle>();
    const box = (
      <div data-testid="box" style={{ blockSize: '10rem', inlineSize: '40rem' }}>
        <Terminal label={LABEL} ref={ref} initialOutput="$ " onInput={onInput} onResize={onResize} />
      </div>
    );
    const screen = await render(box);
    const element = await opened(screen.container);
    ref.current?.write('\u001b[32mready\u001b[0m\r\n');
    await expect.poll(() => rowsText(screen.container)).toContain('ready');
    // Screen-reader mode (default): the accessible buffer holds the output too.
    await expect
      .poll(() => screen.container.querySelector('.xterm-accessibility-tree')?.textContent ?? '')
      .toContain('ready');
    // The theme: xterm paints the code surface the token resolves to.
    const probe = document.createElement('span');
    probe.style.color = 'var(--cc-color-code-bg)';
    element.appendChild(probe);
    const codeBg = getComputedStyle(probe).color;
    probe.remove();
    // xterm 6 paints the background on its scrollable element.
    expect(getComputedStyle(element.querySelector('.xterm-scrollable-element') ?? element).backgroundColor).toBe(
      codeBg,
    );

    await expect.poll(() => onResize.mock.calls.length).toBeGreaterThan(0);
    const first = onResize.mock.lastCall?.[0] as { rows: number; cols: number };
    // The box grows (a panel resized): the fit addon refits and reports more rows.
    screen.getByTestId('box').element().style.blockSize = '20rem';
    await expect.poll(() => (onResize.mock.lastCall?.[0] as { rows: number }).rows).toBeGreaterThan(first.rows);

    const textarea = screen.container.querySelector('textarea');
    expect(textarea).toHaveAttribute('aria-label', LABEL);
    textarea?.focus();
    await userEvent.keyboard('ls');
    await expect.poll(() => onInput.mock.calls.map(([data]) => String(data)).join('')).toBe('ls');
  });

  it('is read-only without onInput: typing goes nowhere', async () => {
    const screen = await render(
      <div style={{ blockSize: '8rem' }}>
        <Terminal label={LABEL} initialOutput="log line" />
      </div>,
    );
    await opened(screen.container);
    await expect.poll(() => rowsText(screen.container)).toContain('log line');
    screen.container.querySelector('textarea')?.focus();
    await userEvent.keyboard('x');
    expect(rowsText(screen.container)).not.toContain('x');
  });

  it('copies the selection with Ctrl+Shift+C and opens links through the UiHost', async () => {
    const fake = host();
    const ref = createRef<TerminalHandle>();
    const screen = await render(
      <UiHostContext value={fake}>
        <div style={{ blockSize: '10rem', inlineSize: '40rem' }}>
          <Terminal label={LABEL} ref={ref} onInput={() => undefined} />
        </div>
      </UiHostContext>,
    );
    await opened(screen.container);
    ref.current?.write('\u001b]8;;https://example.com/docs\u001b\\docs link\u001b]8;;\u001b\\\r\nselect me');
    await expect.poll(() => rowsText(screen.container)).toContain('select me');

    // Select a word by double-clicking it, then the copy shortcut.
    screen.container.querySelector('textarea')?.focus();
    const rows = screen.container.querySelector<HTMLElement>('.xterm-rows');
    const line = rowWith(rows, 'select me');
    await userEvent.dblClick(screenElement(screen.container), { position: at(screen.container, line) });
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    await expect.poll(() => fake.copyText.mock.calls.length).toBe(1);
    expect(String(fake.copyText.mock.calls[0]?.[0])).toBe('select');

    // The OSC 8 hyperlink: a click on its text goes to the host, never window.open.
    const open = vi.spyOn(window, 'open');
    const linkRow = rowWith(rows, 'docs link');
    const target = screenElement(screen.container);
    await userEvent.hover(target, { position: at(screen.container, linkRow) });
    await userEvent.click(target, { position: at(screen.container, linkRow) });
    await expect.poll(() => fake.openExternal.mock.calls.length).toBe(1);
    expect(fake.openExternal.mock.calls[0]?.[0]).toBe('https://example.com/docs');
    expect(open).not.toHaveBeenCalled();
  });

  it('pastes on Ctrl+V and takes text inserted without a key, each once', async () => {
    const onInput = vi.fn();
    const screen = await render(
      <div style={{ blockSize: '8rem', inlineSize: '40rem' }}>
        <Terminal label={LABEL} onInput={onInput} />
      </div>,
    );
    await opened(screen.container);
    const textarea = screen.container.querySelector('textarea');
    if (textarea === null) throw new Error('xterm textarea missing');
    textarea.focus();
    const sent = (): string => onInput.mock.calls.map(([data]) => String(data)).join('');

    // Ctrl+V is left to the browser (whose default is the paste below), never turned into ^V for the program.
    const keys: KeyboardEvent[] = [];
    const seen = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() === 'v') keys.push(event);
    };
    document.addEventListener('keydown', seen, true);
    await userEvent.keyboard('{Control>}v{/Control}');
    document.removeEventListener('keydown', seen, true);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.defaultPrevented).toBe(false);
    expect(sent()).not.toContain('\u0016');
    // The paste event the browser then fires reaches the program as text. (Firefox hides the data of a constructed,
    // untrusted ClipboardEvent, so only an engine that shows it can stand in for the real paste here.)
    const data = new DataTransfer();
    data.setData('text/plain', 'code#state');
    const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    const pasted = paste.clipboardData?.getData('text/plain') ?? '';
    if (navigator.userAgent.includes('Chrome/')) expect(pasted).toBe('code#state');
    textarea.dispatchEvent(paste);
    await expect.poll(sent).toBe(pasted);

    // Text an input method commits with no key down: an input event alone (screen-reader mode is the default).
    textarea.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'IME', bubbles: true }));
    await expect.poll(sent).toBe(`${pasted}IME`);
    // Typed keys still go once (keydown/keypress), not again from their input events.
    await userEvent.keyboard('ab');
    await expect.poll(sent).toBe(`${pasted}IMEab`);
    expect(sent()).toBe(`${pasted}IMEab`);
  });

  it('leaves text inserted without a key to xterm when screen-reader mode is off (sent once)', async () => {
    const onInput = vi.fn();
    const screen = await render(
      <div style={{ blockSize: '8rem', inlineSize: '40rem' }}>
        <Terminal label={LABEL} onInput={onInput} screenReaderMode={false} />
      </div>,
    );
    await opened(screen.container);
    const textarea = screen.container.querySelector('textarea');
    textarea?.focus();
    textarea?.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'IME', bubbles: true }));
    await expect.poll(() => onInput.mock.calls.length).toBe(1);
    expect(onInput.mock.calls.map(([data]) => String(data))).toEqual(['IME']);
  });

  it('focuses through the handle, also when asked before xterm has loaded', async () => {
    const plain = await render(
      <div style={{ blockSize: '8rem' }}>
        <Terminal label={LABEL} onInput={() => undefined} />
      </div>,
    );
    await opened(plain.container);
    expect(plain.container.contains(document.activeElement)).toBe(false);
    await cleanup();
    // Asked in the mount's layout phase: before the engine starts (its effect is a passive one), as a caller asks right
    // after showing it while the engine's chunk may still be loading.
    function FocusedAtMount() {
      const ref = useRef<TerminalHandle>(null);
      useLayoutEffect(() => {
        ref.current?.focus();
      }, []);
      return <Terminal label={LABEL} ref={ref} onInput={() => undefined} />;
    }
    const asked = await render(
      <div style={{ blockSize: '8rem' }}>
        <FocusedAtMount />
      </div>,
    );
    await opened(asked.container);
    await expect.poll(() => document.activeElement === asked.container.querySelector('textarea')).toBe(true);
  });
});
