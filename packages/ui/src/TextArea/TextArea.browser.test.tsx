/**
 * TextArea's script fallback in a real engine (the path WebKitGTK 2.50 and Safari < 26.2 take): the field
 * must fit its content exactly — a field even one border short overflows, scrolls its text by that much and
 * shows a scrollbar.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { resetAutosizeModeForTests } from './autosize.ts';
import { TextArea } from './TextArea.tsx';

function Controlled() {
  const [value, setValue] = useState('');
  return (
    <div style={{ inlineSize: '320px' }}>
      <TextArea label={t('gallery.forms.messageLabel')} value={value} onChange={setValue} maxHeight="composer" />
    </div>
  );
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

function field(): HTMLTextAreaElement {
  const element = document.querySelector('textarea');
  if (element === null) throw new Error('textarea missing');
  return element;
}

function expectFitsContent(): void {
  const element = field();
  expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight);
  expect(element.scrollTop).toBe(0);
}

beforeEach(() => {
  resetAutosizeModeForTests();
  const native = CSS.supports.bind(CSS);
  // Hide field-sizing, as the engines that need the fallback do.
  vi.spyOn(CSS, 'supports').mockImplementation((...args: [string, string?]) =>
    args[0] === 'field-sizing' ? false : args.length === 1 ? native(args[0]) : native(args[0], args[1] ?? ''),
  );
});

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  resetAutosizeModeForTests();
});

describe('TextArea script fallback', () => {
  it('fits its content exactly while below the cap, empty and multi-line', async () => {
    await render(<Controlled />);
    expect(field()).toHaveAttribute('data-autosize', 'js');
    await nextFrame();
    expectFitsContent();

    await userEvent.click(field());
    await userEvent.keyboard('one{Shift>}{Enter}{/Shift}two{Shift>}{Enter}{/Shift}three');
    await nextFrame();
    expectFitsContent();
    expect(field().getBoundingClientRect().height).toBeLessThan(Number.parseFloat(getComputedStyle(field()).maxHeight));
  });

  it('re-measures when its width changes (wrapping), without a keystroke', async () => {
    await render(<Controlled />);
    await userEvent.click(field());
    await userEvent.keyboard('word '.repeat(12));
    await nextFrame();
    expectFitsContent();
    const wide = field().getBoundingClientRect().height;

    const frame = field().closest<HTMLElement>('div[style]');
    if (frame === null) throw new Error('frame missing');
    frame.style.inlineSize = '160px';
    // ResizeObserver → next frame → measurement.
    for (let i = 0; i < 5 && field().getBoundingClientRect().height <= wide; i++) await nextFrame();
    expect(field().getBoundingClientRect().height).toBeGreaterThan(wide);
    // Still below the cap (beyond it, scrolling is the intended behavior).
    expect(field().getBoundingClientRect().height).toBeLessThan(Number.parseFloat(getComputedStyle(field()).maxHeight));
    expectFitsContent();
  });
});
