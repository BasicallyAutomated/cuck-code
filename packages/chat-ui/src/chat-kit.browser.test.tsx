/**
 * The chat kit in a real engine (jsdom has no layout): where each MessageFrame variant puts its body, the quiet bar
 * appearing on hover of the element around the frame, the emoji grid choosing its columns from the space it has
 * (and the keyboard following them), and the caret anchor landing on the caret.
 */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/internal/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../src/copy/index.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { TextArea } from '@cuckcode/ui/internal/TextArea/TextArea.tsx';
import { EmojiPicker } from './EmojiPicker/EmojiPicker.tsx';
import { caretRect } from '@cuckcode/ui/internal/Chat/MentionSuggest/caret.ts';
import { MessageFrame } from './MessageFrame/MessageFrame.tsx';

afterEach(async () => {
  await cleanup();
});

const you = t('gallery.chatKit.people.you');
const robin = t('gallery.chatKit.people.robin');
const text = t('gallery.chatKit.messages.question');

function body(container: Element): DOMRect {
  const element = container.querySelector('[data-message-content]');
  if (element === null) throw new Error('no body');
  return element.getBoundingClientRect();
}

describe('MessageFrame layout', () => {
  it('puts the user and outgoing bubbles at the inline end, incoming at the start after the avatar', async () => {
    const screen = await render(
      <div style={{ inlineSize: '600px' }}>
        <div data-testid="user">
          <MessageFrame variant="user" author={you}>
            {text}
          </MessageFrame>
        </div>
        <div data-testid="incoming">
          <MessageFrame variant="incoming" author={robin} avatar={{ initials: 'R' }}>
            {text}
          </MessageFrame>
        </div>
        <div data-testid="assistant">
          <MessageFrame variant="assistant" author={you} mark="accent">
            {text}
          </MessageFrame>
        </div>
      </div>,
    );
    const frame = (id: string): Element => screen.getByTestId(id).element();
    const outer = frame('user').getBoundingClientRect();
    const user = body(frame('user'));
    expect(Math.abs(user.right - outer.right)).toBeLessThan(1);
    expect(user.width).toBeLessThan(outer.width * 0.8);
    const incoming = body(frame('incoming'));
    const avatar = frame('incoming').querySelector('[role="img"]')?.getBoundingClientRect();
    expect(avatar).toBeDefined();
    expect(incoming.left).toBeGreaterThanOrEqual((avatar?.right ?? 0) - 1);
    expect(incoming.right).toBeLessThan(outer.right);
    // The reply's text starts after the mark, which sits beside its first line.
    const mark = frame('assistant').querySelector('[aria-hidden="true"]')?.getBoundingClientRect();
    const reply = body(frame('assistant'));
    expect(reply.left).toBeGreaterThan(mark?.right ?? Infinity);
    expect(mark?.top).toBeLessThan(reply.bottom);
  });

  it('shows a quiet bar while the element around the frame is hovered, keeping its space', async () => {
    const label = t('chat.message.copy');
    const screen = await render(
      <div>
        <div data-testid="article" style={{ inlineSize: '600px', paddingBlock: '24px' }}>
          <MessageFrame
            variant="assistant"
            author={you}
            barVisibility="quiet"
            actions={<IconButton icon="copy" label={label} tooltip={false} />}
          >
            {text}
          </MessageFrame>
        </div>
        <div data-testid="elsewhere" style={{ blockSize: '40px' }} />
      </div>,
    );
    const button = screen.getByRole('button', { name: label }).element();
    const bar = button.parentElement;
    if (bar === null) throw new Error('no bar');
    // The pointer is where an earlier test left it, and that can be over the new article (Firefox keeps it
    // there): it starts outside.
    await userEvent.hover(screen.getByTestId('elsewhere'));
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    await expect.poll(() => getComputedStyle(bar).opacity).toBe(fine ? '0' : '1');
    expect(bar.getBoundingClientRect().height).toBeGreaterThan(0);
    await userEvent.hover(screen.getByTestId('article'));
    await expect.poll(() => getComputedStyle(bar).opacity).toBe('1');
  });
});

describe('EmojiPicker grid', () => {
  it('chooses fewer columns in a narrow space, and ArrowDown follows the drawn rows', async () => {
    const screen = await render(
      <div style={{ inlineSize: '180px' }}>
        <EmojiPicker onSelect={() => undefined} />
      </div>,
    );
    const grid = screen.getByRole('grid');
    await expect.element(grid).toBeVisible();
    const rows = grid.element().querySelectorAll('[role="row"]');
    const columns = rows[0]?.querySelectorAll('button').length ?? 0;
    expect(columns).toBeGreaterThan(1);
    expect(columns).toBeLessThan(8);
    const cells = [...grid.element().querySelectorAll('button')];
    expect(grid.element().scrollWidth).toBeLessThanOrEqual(grid.element().clientWidth + 1);
    cells[0]?.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(cells[columns]);
    const below = cells[columns]?.getBoundingClientRect();
    const first = cells[0]?.getBoundingClientRect();
    expect(Math.abs((below?.left ?? 0) - (first?.left ?? 1))).toBeLessThan(1);
    expect(below?.top).toBeGreaterThan(first?.top ?? Infinity);
  });
});

describe('useCaretAnchor', () => {
  it('measures the caret: further along the line as the text grows, and on the next line after a newline', async () => {
    const screen = await render(
      <div style={{ inlineSize: '300px' }}>
        <TextArea label={t('gallery.chatKit.mentionField')} value="" onChange={() => undefined} />
      </div>,
    );
    const field = screen.getByRole('textbox').element() as HTMLTextAreaElement;
    field.focus();
    const box = field.getBoundingClientRect();
    field.value = 'hi';
    field.setSelectionRange(2, 2);
    const short = caretRect(field);
    field.value = 'hi there @ro';
    field.setSelectionRange(12, 12);
    const long = caretRect(field);
    expect(long.left).toBeGreaterThan(short.left);
    expect(long.left).toBeLessThan(box.right);
    expect(long.top).toBeGreaterThanOrEqual(box.top);
    field.value = 'hi\n@';
    field.setSelectionRange(4, 4);
    const next = caretRect(field);
    expect(next.top).toBeGreaterThan(long.top);
    expect(next.height).toBeGreaterThan(0);
  });
});
