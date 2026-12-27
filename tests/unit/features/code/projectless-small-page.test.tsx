/**
 * A chat on sessions on a phone (or a short page: 200% text) keeps the conversation and its composer on screen: the
 * chat's own row (session picker, Move into a project…) and its notice are behind "Chat options" in the header, which
 * opens them in a sheet (e2e chat/viewport.spec.ts "rotating with the keyboard up": the composer was under the
 * keyboard; chat/keyboard.spec.ts at 200% text: the conversation was below the fold). On wide layouts the row is in
 * the page header, as a project chat's controls are on its pane (2026-12-11, one chat). The host's navigation also says where focus goes as the chat appears (the compact list: its
 * heading), and the host's "focus the composer" shortcut reaches its field (keyboard.spec.ts › shortcuts).
 *
 * Negative control: before this, the compact page drew the session row inline, had no "Chat options", and the heading
 * and composer were never focused for the host.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import type { SessionChatProps } from '../../../../src/app/session-chat/types.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

afterEach(cleanup);

async function openChat(
  layout: 'expanded' | 'compact',
  placing: Pick<SessionChatProps, 'initialFocus' | 'composerRef'> = {},
) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const chat = await handle.client.startProjectlessChat({});
  const api = {
    ...handle.client,
    getCodeSessionRunsOn: async (...args: Parameters<typeof handle.client.getCodeSessionRunsOn>) => ({
      ...(await handle.client.getCodeSessionRunsOn(...args)),
      peer: null,
      machine: null,
      engine: { kind: 'agent' as const },
    }),
  };
  renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} {...placing} /> }], {
    services: createTestServices({
      api,
      apiHandle: handle,
      markdown: {
        store: { get: () => undefined, subscribe: () => () => undefined },
        openStream: () => undefined,
        closeStream: () => undefined,
        renderMessages: () => Promise.resolve(),
      } as unknown as MarkdownClient,
    }),
    layout: createFakeLayoutController(layout),
  });
  return handle;
}

const moveLabel = () => t('chat.moveToProject.action');

describe('a chat on sessions on a small page', () => {
  it('on a phone: the chat row and notice are behind "Chat options", which opens them in a sheet', async () => {
    const handle = await openChat('compact');
    const options = await screen.findByRole('button', { name: t('code.chats.options') }, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: moveLabel() })).toBeNull();
    expect(screen.queryByText(t('chat.moveToProject.notice'))).toBeNull();
    fireEvent.click(options);
    const sheet = await screen.findByRole('dialog', { name: t('code.chats.options') });
    expect(sheet).toContainElement(screen.getByRole('button', { name: moveLabel() }));
    expect(sheet).toContainElement(screen.getByText(t('chat.moveToProject.notice')));
    handle.dispose();
  });

  // 2026-12-11: on a wide
  // layout its controls sit in the page's header, as a project chat's sit on its pane, and the conversation starts the
  // chat body (the notice is only in "Chat options" on a small page).
  it('on a wide layout: the chat row is in the page header, as a project chat\'s, with no notice and no "Chat options"', async () => {
    const handle = await openChat('expanded');
    const move = await screen.findByRole('button', { name: moveLabel() }, { timeout: 5000 });
    const header = screen.getByRole('heading', { level: 1 }).closest('header');
    expect(header).not.toBeNull();
    expect(header).toContainElement(move);
    expect(screen.queryByText(t('chat.moveToProject.notice'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('code.chats.options') })).toBeNull();
    handle.dispose();
  });

  it('focuses the heading once it names the chat, when the host asks for it', async () => {
    const handle = await openChat('compact', { initialFocus: 'heading' });
    await waitFor(
      () => {
        expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
      },
      { timeout: 5000 },
    );
    expect(document.activeElement?.textContent).not.toBe('');
    handle.dispose();
  });

  it('hands the host its composer field, and focuses it when the host asks for it', async () => {
    const composerRef = createRef<HTMLTextAreaElement>();
    const handle = await openChat('expanded', { initialFocus: 'composer', composerRef });
    const field = await screen.findByRole('textbox', { name: t('code.chats.composerLabel') }, { timeout: 5000 });
    expect(composerRef.current).toBe(field);
    await waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    act(() => {
      field.blur();
    });
    act(() => {
      composerRef.current?.focus();
    });
    expect(document.activeElement).toBe(field);
    handle.dispose();
  });
});
