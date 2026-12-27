/**
 * What the Chat tab needs from the shared message actions (one-chat step 2b): Copy writes the text it is given (a
 * reply with its sources as footnote citations), a reply carries the thumbs, and the More menu takes the chat's own
 * rows (Copy link, Report, plugin items) after Resend and Fork, all in one list. `MessageActionBar` is the same bar
 * for a row that has no `Message` object (the Chat tab's rows have primitive props): its Resend asks its caller.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../src/api/contract/index.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import {
  ALL_MESSAGE_ACTIONS,
  ChatMessageActions,
  MessageActionBar,
  type MessageControls,
} from '../../../src/app/chat-surface/actions/index.ts';

afterEach(() => {
  cleanup();
});

const message = (role: Message['role']): Message => ({
  id: role === 'user' ? 'u1' : 'a1',
  conversationId: 'c1',
  role,
  content: role === 'user' ? 'Hello there' : 'Swallows fly far.[1]',
  status: 'complete',
  position: role === 'user' ? 0 : 1,
  createdAt: '2026-12-09T10:00:00.000Z',
});

const controls = (): MessageControls => ({
  edit: vi.fn(),
  resend: vi.fn(() => Promise.resolve(true)),
  filesAt: () => ({ changed: false, checkpointed: false }),
  regenerate: vi.fn(),
  fork: vi.fn(),
  rewind: vi.fn(() => Promise.resolve()),
  checkpointed: () => false,
});

const extra = (id: string, label: string): MenuItemSpec => ({ id, label: label as CopyText, onSelect: vi.fn() });

describe('the shared message actions, with what the Chat tab gives them', () => {
  it('copies the text given, shows the thumbs, and lists the extra rows after Resend and Fork', async () => {
    const user = userEvent.setup();
    const onRate = vi.fn();
    render(
      <ChatMessageActions
        message={message('assistant')}
        latest
        running={false}
        canFork
        controls={controls()}
        caps={{ ...ALL_MESSAGE_ACTIONS, rewind: false }}
        copyText={'Swallows fly far.[^1]\n\n[^1]: https://birds.example.org'}
        feedback={{ value: null, reason: null, onChange: onRate, onReasonChange: vi.fn() }}
        extraItems={[extra('copy-link', 'Copy link'), extra('report', 'Report reply'), extra('plugin', 'Count')]}
      />,
    );
    await user.click(screen.getByRole('button', { name: String(t('ui.feedback.up')) }));
    expect(onRate).toHaveBeenCalledWith('up');
    await user.click(screen.getByRole('button', { name: String(t('ui.messageActions.copy')) }));
    // user-event's clipboard holds what Copy wrote.
    expect(await navigator.clipboard.readText()).toBe('Swallows fly far.[^1]\n\n[^1]: https://birds.example.org');
    await user.click(screen.getByRole('button', { name: String(t('ui.messageActions.more')) }));
    const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(items).toEqual([String(t('chatSurface.message.fork')), 'Copy link', 'Report reply', 'Count']);
  });

  it("MessageActionBar: a row's Resend and Edit go to its caller, with its key and words", async () => {
    const user = userEvent.setup();
    const onResend = vi.fn();
    const bound = controls();
    render(
      <MessageActionBar
        messageKey="slot-1"
        role="user"
        content="Hello there"
        latest={false}
        running={false}
        canFork={false}
        checkpointed={false}
        controls={bound}
        caps={{ edit: true, resend: true, regenerate: true, fork: false, rewind: false }}
        onResend={onResend}
        extraItems={[extra('copy-link', 'Copy link')]}
      />,
    );
    await user.click(screen.getByRole('button', { name: String(t('ui.messageActions.edit')) }));
    expect(bound.edit).toHaveBeenCalledWith('slot-1', 'Hello there');
    await user.click(screen.getByRole('button', { name: String(t('ui.messageActions.more')) }));
    const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(items).toEqual([String(t('chatSurface.message.resend')), 'Copy link']);
    await user.click(screen.getByRole('menuitem', { name: String(t('chatSurface.message.resend')) }));
    expect(onResend).toHaveBeenCalledWith('slot-1', 'Hello there');
  });
});
