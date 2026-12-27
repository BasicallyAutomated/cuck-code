/**
 * A chat on sessions keeps the Chat tab's memory and knowledge settings (one-chat step 15; lane S 14b's session chat
 * settings): its options menu has "Use memory" and "Knowledge bases" (the ones a chat may use), and a change goes to
 * the session (`updateCodeSession`), applying from its next message. Over the projectless chat page (the Chat tab's
 * surface) and the in-process mock backend. Negative control: before this change the menu had neither row.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { contextTools: true } }),
);

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const optionsName = new RegExp(`^${t('ui.composerMenu.trigger')}`);

describe('a chat on sessions’ own settings', () => {
  it('memory and the knowledge bases, changed on its session', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const update = vi.fn(handle.client.updateCodeSession);
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({
        api: { ...handle.client, updateCodeSession: update },
        apiHandle: handle,
        markdown,
      }),
      layout: createFakeLayoutController('expanded'),
    });
    fireEvent.click(await screen.findByRole('button', { name: optionsName }, { timeout: 5000 }));
    const memory = await screen.findByRole('switch', { name: t('chat.agent.tools.useMemory') });
    await waitFor(() => {
      expect(memory).toBeEnabled();
    });
    expect(memory).toBeChecked();
    fireEvent.click(memory);
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(chat.id, { useMemory: false });
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: t('chat.agent.tools.useMemory') })).not.toBeChecked();
    });

    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('chat.agent.tools.knowledgeGroup')) }));
    const handbook = await screen.findByRole('switch', { name: 'Company handbook' });
    expect(handbook).not.toBeChecked();
    fireEvent.click(handbook);
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(chat.id, { knowledgeBaseIds: [expect.any(String)] });
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Company handbook' })).toBeChecked();
    });
    cleanup();
    handle.dispose();
  });
});
