import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { resetAutosizeModeForTests } from './autosize.ts';
import { TextArea } from './TextArea.tsx';

const label = t('gallery.forms.messageLabel');

function Controlled() {
  const [value, setValue] = useState('');
  return <TextArea label={label} value={value} onChange={setValue} maxHeight="composer" />;
}

let scrollHeight = 40;

beforeEach(() => {
  resetAutosizeModeForTests();
  scrollHeight = 40;
  // jsdom has no layout: report a content height that grows with the number of lines.
  vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLTextAreaElement,
  ) {
    return scrollHeight * Math.max(1, this.value.split('\n').length);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetAutosizeModeForTests();
});

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

describe('TextArea auto-grow', () => {
  it('uses field-sizing (no script) where CSS supports it', async () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(true);
    const user = userEvent.setup();
    render(<Controlled />);
    const field = screen.getByRole('textbox', { name: label });
    expect(field).toHaveAttribute('data-autosize', 'css');
    await user.type(field, 'a{Shift>}{Enter}{/Shift}b');
    await nextFrame();
    expect(field.style.height).toBe('');
  });

  it('falls back to a rAF-batched script, chosen once via CSS.supports', async () => {
    const supports = vi.spyOn(CSS, 'supports').mockReturnValue(false);
    const user = userEvent.setup();
    render(<Controlled />);
    const field = screen.getByRole('textbox', { name: label });
    expect(field).toHaveAttribute('data-autosize', 'js');
    expect(supports).toHaveBeenCalledWith('field-sizing', 'content');
    await nextFrame();
    expect(field.style.height).toBe('40px');

    await user.type(field, 'one{Shift>}{Enter}{/Shift}two{Shift>}{Enter}{/Shift}three');
    await nextFrame();
    expect(field.style.height).toBe('120px');
    // Decided once per page, not per render.
    expect(supports).toHaveBeenCalledTimes(1);
  });

  it('sizes the border box: adds the block borders scrollHeight leaves out, so the field never overflows', async () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(false);
    // A 1px border on each side: offsetHeight (border box) is 2px taller than clientHeight (padding box).
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this instanceof HTMLTextAreaElement ? 42 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this instanceof HTMLTextAreaElement ? 40 : 0;
    });
    const user = userEvent.setup();
    render(<Controlled />);
    await nextFrame();
    expect(field().style.height).toBe('42px');
    await user.type(field(), 'one{Shift>}{Enter}{/Shift}two');
    await nextFrame();
    expect(field().style.height).toBe('82px');
  });

  it('re-measures when the field changes inline size (wrapping changes), not on its own height writes', async () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(false);
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly observe = vi.fn();
        readonly unobserve = vi.fn();
        readonly disconnect = vi.fn();
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
      },
    );
    const resize = (inlineSize: number, blockSize: number): void => {
      const entry = {
        borderBoxSize: [{ inlineSize, blockSize }],
        contentRect: { width: inlineSize, height: blockSize },
      } as unknown as ResizeObserverEntry;
      for (const callback of observers) callback([entry], {} as ResizeObserver);
    };
    render(<Controlled />);
    await nextFrame();
    expect(field().style.height).toBe('40px');
    expect(observers).toHaveLength(1);

    resize(300, 40); // initial observation: the mount already measured
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    resize(300, 80); // block size only (this script's own write): ignored
    expect(raf).not.toHaveBeenCalled();

    // Narrower: the content wraps onto more lines.
    scrollHeight = 60;
    resize(200, 40);
    expect(raf).toHaveBeenCalledTimes(1);
    await nextFrame();
    expect(field().style.height).toBe('60px');
  });

  it('coalesces a burst of input into one measurement per frame', async () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(false);
    const user = userEvent.setup({ delay: null });
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    render(<Controlled />);
    await nextFrame();
    raf.mockClear();
    await user.type(field(), 'abc');
    // One frame scheduled for the whole burst (plus the test's own nextFrame below).
    expect(raf.mock.calls.length).toBeLessThanOrEqual(1);
    await nextFrame();
  });
});

function field(): HTMLElement {
  return screen.getByRole('textbox', { name: label });
}
