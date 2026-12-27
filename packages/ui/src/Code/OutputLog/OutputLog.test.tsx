import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../../Announcer/store.ts';
import type { UiHost } from '../../types.ts';
import { UiHostContext } from '../../UiProvider/host.ts';
import { stripAnsi } from './ansi.ts';
import { OutputLog } from './OutputLog.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

const label = t('gallery.codingTerminal.outputLog.label');
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `line ${String(i + 1)}`).join('\n');

describe('stripAnsi', () => {
  it('removes colours, cursor movement and OSC sequences, keeping the text', () => {
    expect(stripAnsi('\u001b[1;32mPASS\u001b[0m src/a.test.ts')).toBe('PASS src/a.test.ts');
    expect(stripAnsi('a\u001b[2K\u001b[1Gb')).toBe('ab');
    expect(stripAnsi('\u001b]0;title\u0007done')).toBe('done');
    expect(stripAnsi('\u001b]8;;https://example.com\u001b\\link\u001b]8;;\u001b\\')).toBe('link');
    expect(stripAnsi('\u009b31mred')).toBe('red');
  });

  it('resolves carriage-return overwrites per line and normalises CRLF', () => {
    expect(stripAnsi('10%\r50%\r100%\ndone')).toBe('100%\ndone');
    expect(stripAnsi('abcdef\rXY')).toBe('XYcdef');
    expect(stripAnsi('one\r\ntwo\r\n')).toBe('one\ntwo\n');
  });

  it('drops other control characters but keeps tabs', () => {
    expect(stripAnsi('a\u0007b\u0008c\td')).toBe('abc\td');
  });
});

describe('OutputLog', () => {
  it('shows the text without escape sequences in a named, keyboard-scrollable region', () => {
    render(<OutputLog label={label} text={'\u001b[31merror\u001b[0m: boom\n'} />);
    const region = screen.getByRole('region', { name: label });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveTextContent('error: boom');
    expect(region.textContent).not.toContain('\u001b');
  });

  it('says there is no output yet when empty, and cannot copy', () => {
    render(<OutputLog label={label} text="" />);
    expect(screen.getByText(t('ui.code.terminal.output.empty'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('ui.code.terminal.output.copy') })).toBeDisabled();
  });

  it('shows the tail of a long log first, then all of it', async () => {
    const user = userEvent.setup();
    render(<OutputLog label={label} text={lines(20)} collapsedLines={5} />);
    const region = screen.getByRole('region', { name: label });
    expect(region).toHaveTextContent('line 16');
    expect(region).not.toHaveTextContent('line 15');
    expect(screen.getByText(t('ui.code.terminal.output.hidden.other', { count: '15' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.code.terminal.output.showAll.other', { count: '20' }) }));
    expect(region).toHaveTextContent('line 1');
    await user.click(screen.getByRole('button', { name: t('ui.code.terminal.output.showLast.other', { count: '5' }) }));
    expect(region).not.toHaveTextContent('line 15');
  });

  it('has no "Show all" for a short log', () => {
    render(<OutputLog label={label} text={lines(3)} />);
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('copies the whole plain log through the host, started in the click, and announces it', async () => {
    let settle: (copied: boolean) => void = () => undefined;
    const copyText = vi.fn<UiHost['copyText']>(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve;
        }),
    );
    const host: UiHost = { copyText, openExternal: () => Promise.resolve(false) };
    render(
      <UiHostContext value={host}>
        <AnnouncerRegion />
        <OutputLog label={label} text={`\u001b[1m${lines(20)}\u001b[0m`} collapsedLines={2} />
      </UiHostContext>,
    );
    fireEvent.click(screen.getByRole('button', { name: t('ui.code.terminal.output.copy') }));
    expect(copyText).toHaveBeenCalledExactlyOnceWith(lines(20));
    await act(async () => {
      settle(true);
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: t('ui.code.terminal.output.copied') })).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.code.terminal.output.copied'), { selector: '[aria-live] *, [aria-live]' }),
    ).toBeTruthy();
  });

  it('follows the end while streaming unless the reader scrolled up', () => {
    const { rerender } = render(<OutputLog label={label} text={lines(30)} streaming collapsedLines={100} />);
    const region = screen.getByRole('region', { name: label });
    // jsdom has no layout: give the scroller a size so "at the end" means something.
    Object.defineProperty(region, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(region, 'scrollHeight', { configurable: true, get: () => 1000 });
    rerender(<OutputLog label={label} text={lines(31)} streaming collapsedLines={100} />);
    expect(region.scrollTop).toBe(1000);
    region.scrollTop = 100;
    fireEvent.scroll(region);
    rerender(<OutputLog label={label} text={lines(32)} streaming collapsedLines={100} />);
    expect(region.scrollTop).toBe(100);
  });
});
