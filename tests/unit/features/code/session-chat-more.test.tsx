/**
 * A chat on sessions keeps the Chat tab's More rows on its messages (one chat, lane 15d item 4; the shared actions'
 * `extraItems`, fa8b9b20d): Copy link (`reach.deepLinks`: the message's link, `/l/message/<chat>/<message>`, which
 * opens the chat at it), Report on a reply (`moderation.report`) and the plugins' message actions (`plugins.runtime`),
 * after Resend and Fork in one More menu; the person's words take Copy link and the plugins' items, never Report.
 * Over the projectless chat page (the Chat tab's surface) and the in-process mock backend.
 *
 * Negative control: before this change a session chat's More menu had none of them.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    reach: { deepLinks: true },
    moderation: { report: true },
    plugins: { runtime: true },
  }),
);

/** One plugin action on every message (the plugin runtime itself is tested in tests/unit/plugins). */
const PLUGIN_LABEL = vi.hoisted(() => 'Count the words');
vi.mock('../../../../src/app/plugins/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/app/plugins/index.ts')>();
  const items: readonly MenuItemSpec[] = [
    { id: 'plugin:count', label: PLUGIN_LABEL as CopyText, onSelect: () => undefined },
  ];
  return { ...actual, usePluginMessageActions: () => items };
});

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const message = (chatId: string, over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  conversationId: chatId,
  status: 'complete',
  position: 1,
  createdAt: '2026-12-09T08:00:00.000Z',
  ...over,
});

const menuNames = (): string[] => screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('a chat on sessions’ More menu', () => {
  it('has Copy link, Report and the plugins’ items; Copy link copies the message’s link', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const api = {
      ...handle.client,
      listCodeSessionMessages: () =>
        Promise.resolve({
          data: [
            message(chat.id, { id: 't1:in', role: 'user', content: 'Plan a trip' }),
            message(chat.id, {
              id: 't1',
              role: 'assistant',
              content: 'Day one…',
              parts: [{ type: 'text', text: 'Day one…' }],
            }),
          ],
          prevCursor: null,
          nextCursor: null,
        }),
    };
    const services = createTestServices({ api, apiHandle: handle, markdown });
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services,
      layout: createFakeLayoutController('expanded'),
    });
    await screen.findByText('Day one…', {}, { timeout: 5000 });
    const [mine, reply] = screen.getAllByRole('button', { name: t('ui.messageActions.more') });
    if (mine === undefined || reply === undefined) throw new Error('two rows with a More menu expected');

    fireEvent.click(reply);
    await screen.findByRole('menuitem', { name: PLUGIN_LABEL });
    expect(menuNames()).toEqual(
      expect.arrayContaining([t('reach.link.copy'), t('moderation.report.reply'), PLUGIN_LABEL]),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: t('reach.link.copy') }));
    await waitFor(() => {
      expect(services.platform.mocks.copyText).toHaveBeenCalledWith(
        expect.stringContaining(`/l/message/${chat.id}/t1`),
      );
    });

    fireEvent.click(mine);
    await screen.findByRole('menuitem', { name: PLUGIN_LABEL });
    expect(menuNames()).toContain(t('reach.link.copy'));
    expect(menuNames()).not.toContain(t('moderation.report.reply'));
    expect(menuNames()).not.toContain(t('moderation.report.message'));
    cleanup();
    handle.dispose();
  });
});
