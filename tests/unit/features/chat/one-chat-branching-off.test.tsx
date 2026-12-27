/**
 * `chat.branching` off on the one chat (a chat on sessions: the Chat tab's chats, the Code tab's projectless ones): the
 * person's words keep their versions on the server (decision D1), but no ‹n/m› navigator shows under them and nothing
 * asks for another version. On: tests/unit/features/code/code-versions.test.tsx.
 *
 * Negative control: after one chat step 17 the switch had no reader and the navigator showed whatever it said.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Message } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { branching: false },
  }),
);

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const at = '2026-12-10T08:00:00.000Z';

describe('chat.branching off on the one chat', () => {
  it('pins the switch off', () => {
    expect(CAPABILITIES.chat.branching).toBe(false);
  });

  it('words with versions show no navigator', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const base = { conversationId: chat.id, status: 'complete', position: 1, createdAt: at } as const;
    const messages: Message[] = [
      { ...base, id: 't2:in', role: 'user', content: 'Porto, then', versions: { ids: ['t1:in', 't2:in'], index: 1 } },
      { ...base, id: 't2', role: 'assistant', content: 'Porto it is.' },
    ];
    const switchCodeMessageVersion = vi.fn(() => Promise.resolve({ continues: null }));
    const api = {
      ...handle.client,
      switchCodeMessageVersion,
      listCodeSessionMessages: () => Promise.resolve({ data: messages, prevCursor: null, nextCursor: null }),
    };
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    expect(await screen.findByText('Porto it is.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Porto, then')).toBeTruthy();
    expect(screen.queryByRole('group', { name: t('ui.branchNavigator.label') })).toBeNull();
    expect(switchCodeMessageVersion).not.toHaveBeenCalled();
    handle.dispose();
  });
});
