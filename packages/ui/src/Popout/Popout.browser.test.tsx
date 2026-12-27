/**
 * The overlay kit in a real engine (layout, timing, real pointer and keys):
 *  - hover intent: a hover popout is not open before its delay and is after it;
 *  - right-to-left: an `end` placement (from-rail) opens to the trigger's left;
 *  - reduced motion: the root `data-reduced-motion` zeroes the popup's transition (the tokens do it);
 *  - 200% text: a popout stays inside a phone-width viewport column;
 *  - tear-off: a pinned panel moves with its bar dragged and with the arrow keys on Move;
 *  - Modal: the page behind is inert while it is open.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { Modal } from '../Modal/Modal.tsx';
import { Text } from '../Text/Text.tsx';
import { UiProvider } from '../UiProvider/UiProvider.tsx';
import { Popout } from './Popout.tsx';

afterEach(async () => {
  document.documentElement.style.fontSize = '';
  document.documentElement.removeAttribute('dir');
  document.documentElement.removeAttribute('data-reduced-motion');
  await cleanup();
});

const label = t('gallery.overlayPlayground.popout.label');
const title = t('gallery.overlayPlayground.popout.title');
const body = t('gallery.overlayPlayground.popout.body');
const tryIt = t('gallery.overlayPlayground.popout.trigger');

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"]');

describe('Popout in a real engine', () => {
  it('hover intent: closed before the delay, open after it', async () => {
    const screen = await render(
      <Popout preset="tooltip-rich" config={{ hoverDelay: 400 }} trigger={<Button>{tryIt}</Button>} label={label}>
        <Text>{body}</Text>
      </Popout>,
    );
    await userEvent.hover(screen.getByRole('button', { name: tryIt }));
    await sleep(150);
    expect(dialog()).toBeNull();
    // The project's poll budget (vitest.config.ts): a loaded engine can open it well after the delay.
    await expect.poll(() => dialog()).not.toBeNull();
  });

  it('mirrors an end placement on a right-to-left page (html[dir], through UiProvider)', async () => {
    document.documentElement.dir = 'rtl';
    const screen = await render(
      <UiProvider>
        {/* The trigger sits at the right (the inline start); the popup has room on its left (the inline end). */}
        <Popout preset="from-rail" config={{ size: 'auto' }} trigger={<Button>{tryIt}</Button>} label={label}>
          <Text>{title}</Text>
        </Popout>
      </UiProvider>,
    );
    const trigger = screen.getByRole('button', { name: tryIt });
    await trigger.click();
    await expect.poll(() => dialog()).not.toBeNull();
    const anchor = trigger.element().getBoundingClientRect();
    // Positioned (after a frame or two): its inline-end side, the trigger's left, on a right-to-left page.
    await expect
      .poll(() => {
        const popup = (dialog() as HTMLElement).getBoundingClientRect();
        return { right: Math.round(popup.right), anchorLeft: Math.round(anchor.left), width: Math.round(popup.width) };
      })
      .toSatisfy(({ right, anchorLeft }: { right: number; anchorLeft: number }) => right <= anchorLeft + 1);
  });

  it('reduced motion zeroes the popup transition', async () => {
    document.documentElement.setAttribute('data-reduced-motion', 'true');
    const screen = await render(
      <Popout preset="info" trigger={<Button>{tryIt}</Button>} label={label}>
        <Text>{body}</Text>
      </Popout>,
    );
    await screen.getByRole('button', { name: tryIt }).click();
    await expect.poll(() => dialog()).not.toBeNull();
    const durations = getComputedStyle(dialog() as HTMLElement)
      .transitionDuration.split(',')
      .map((value) => Number.parseFloat(value));
    expect(durations.every((value) => value === 0)).toBe(true);
  });

  it('stays inside a phone-width column at 200% text', async () => {
    document.documentElement.style.fontSize = '200%';
    const screen = await render(
      <div style={{ inlineSize: '390px' }}>
        <Popout preset="info" config={{ size: 'lg' }} trigger={<Button>{tryIt}</Button>} label={label} title={title}>
          <Text>{body}</Text>
        </Popout>
      </div>,
    );
    await screen.getByRole('button', { name: tryIt }).click();
    await expect.poll(() => dialog()).not.toBeNull();
    const box = (dialog() as HTMLElement).getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  });

  it('a pinned panel moves with its bar dragged and with the arrow keys on Move', async () => {
    const screen = await render(
      <>
        <div data-testid="drop" style={{ blockSize: '4rem', inlineSize: '4rem', marginBlockStart: '20rem' }} />
        <Popout
          preset="preview"
          config={{ triggers: ['click'] }}
          trigger={<Button>{tryIt}</Button>}
          label={label}
          title={title}
        >
          <Text>{body}</Text>
        </Popout>
      </>,
    );
    await screen.getByRole('button', { name: tryIt }).click();
    await screen.getByRole('button', { name: t('ui.popout.pin') }).click();
    const panel = (): HTMLElement => document.querySelector<HTMLElement>('[data-ui="popout-panel"]') as HTMLElement;
    await expect.poll(() => document.querySelector('[data-ui="popout-panel"]')).not.toBeNull();
    const before = panel().getBoundingClientRect();
    const move = screen.getByRole('button', { name: t('ui.popout.move') });
    await move.click();
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(() => Math.round(panel().getBoundingClientRect().top - before.top)).toBe(16);
    const afterKeys = panel().getBoundingClientRect();
    await userEvent.dragAndDrop(screen.getByRole('heading', { name: title }), screen.getByTestId('drop'));
    await expect.poll(() => panel().getBoundingClientRect().top !== afterKeys.top).toBe(true);
  });

  it('Modal makes the page behind inert while it is open', async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <Button>{tryIt}</Button>
          <Modal open={open} onOpenChange={setOpen} title={title}>
            <Text>{body}</Text>
          </Modal>
        </>
      );
    }
    const screen = await render(<Harness />);
    const behind = screen.getByRole('button', { name: tryIt, includeHidden: true }).element();
    await expect.poll(() => behind.closest('[inert]') !== null).toBe(true);
    behind.focus();
    expect(document.activeElement).not.toBe(behind);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => behind.closest('[inert]')).toBeNull();
  });
});
