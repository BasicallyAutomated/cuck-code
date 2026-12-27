/**
 * ChatStrip in a real engine (layout, scrolling): on a phone-wide row the "All chats" control has a place of its own.
 * The accounts walks saw it sit over the last chat: the row was cut a hair before it, the chat's text running into
 * it. Now the control stands apart (space and a hairline at its start), the row never runs under it, and scrolled to
 * its end the last chat ends in a little air before the row's edge.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { t } from '../../../../../src/copy/index.ts';
import type { ChatStripItem } from '../../types.ts';
import { readLengthToken } from '../../lib/tokens.ts';
import { ChatStrip } from './ChatStrip.tsx';

beforeEach(async () => {
  await page.viewport(390, 844);
});

afterEach(async () => {
  await cleanup();
});

const NAMES = ['fix', 'deps', 'trip', 'start'] as const;
// Twelve chats: far more than a phone's row shows, so the row scrolls and is cut at its end.
const items: readonly ChatStripItem[] = Array.from({ length: 12 }, (_, index) => {
  const name = NAMES[index % NAMES.length] ?? 'fix';
  return {
    id: `chat-${String(index)}`,
    label: t(`gallery.codingChrome.chatStrip.${name}`),
    to: `#chat-${String(index)}`,
    context: t('gallery.codingChrome.chatStrip.project'),
  };
});

async function mount() {
  const screen = await render(
    <div style={{ inlineSize: '358px' }}>
      <ChatStrip
        label={t('gallery.codingChrome.chatStrip.label')}
        items={items}
        currentId="chat-0"
        more={{ label: t('gallery.codingChrome.chatStrip.more'), onPress: () => undefined }}
      />
    </div>,
  );
  const strip = screen.container.querySelector<HTMLElement>('[data-ui="chat-strip"]');
  const list = strip?.querySelector('ul');
  const scroller = list?.parentElement;
  const button = strip?.querySelector<HTMLElement>('[data-ui="button"]');
  const more = button?.parentElement;
  if (!strip || !list || !scroller || !button || !more) throw new Error('chat strip parts missing');
  return { scroller, list, button, more };
}

describe('ChatStrip on a phone', () => {
  it('"All chats" stands apart from the row: the row ends before it, with space and a hairline between', async () => {
    const { scroller, button, more } = await mount();
    const space = readLengthToken('--cc-space-2');
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
    const row = scroller.getBoundingClientRect();
    const control = button.getBoundingClientRect();
    // Never over the row: the button starts past the row's edge, by at least the space and the hairline.
    expect(control.left - row.right).toBeGreaterThanOrEqual(space);
    const edge = getComputedStyle(more);
    expect(Number.parseFloat(edge.borderInlineStartWidth)).toBeGreaterThan(0);
    expect(edge.borderInlineStartStyle).toBe('solid');
  });

  it('scrolled to its end, the last chat ends in a little air before the row’s edge', async () => {
    const { scroller, list } = await mount();
    scroller.scrollLeft = scroller.scrollWidth;
    await expect.poll(() => scroller.scrollLeft).toBeGreaterThan(0);
    const last = list.lastElementChild;
    if (last === null) throw new Error('no chats');
    const space = readLengthToken('--cc-space-2');
    expect(scroller.getBoundingClientRect().right - last.getBoundingClientRect().right).toBeGreaterThanOrEqual(
      space - 0.5,
    );
  });
});
